import { beforeEach, describe, expect, it } from "vitest";
import {
  CatalogItem,
  CatalogVariant,
  Category,
  createSaleLineSnapshot,
  SaleLineSnapshot,
} from "../../lib/catalogue/catalog";
import {
  DiscountPermissions,
  DiscountRule,
} from "../../lib/finance/discountRules";
import { QUANTITY_SCALE } from "../../lib/finance/sales";
import {
  addLineToSale,
  cancelSale,
  completeSale,
  createSaleLine,
  SaleLine,
  SaleLineDiscountSnapshot,
  SaleTransaction,
} from "../../lib/sales/transactions";
import {
  canonicalizeJson,
  computePayloadHash,
  InMemorySalesRepository,
} from "../../lib/sales/adapters/inMemorySalesRepository";
import { IDEMPOTENCY_OPERATIONS } from "../../lib/sales/repository";
import {
  DuplicateTransactionError,
  FinancialIntegrityViolationError,
  IdempotencyPayloadMismatchError,
  ImmutableIdentityViolationError,
  InvalidTransactionStateError,
  SalesInputValidationError,
  StaleVersionError,
  UnauthorizedBusinessError,
} from "../../lib/sales/errors";

describe("Sales Repository & In-Memory Adapter", () => {
  const businessIdA = "biz-alpha";
  const businessIdB = "biz-beta";

  const sampleCategory: Category = {
    id: "cat-services",
    businessId: businessIdA,
    name: "Services",
    status: "active",
  };

  const sampleItemA: CatalogItem = {
    id: "item-paper",
    businessId: businessIdA,
    name: "A4 Printing Paper",
    type: "product",
    categoryId: "cat-services",
    hasVariants: false,
    allowFractionalQuantity: false,
    unitPriceKobo: 500_000, // ₦5,000
    status: "active",
  };

  const sampleSnapshotA: SaleLineSnapshot = createSaleLineSnapshot({
    item: sampleItemA,
    category: sampleCategory,
    quantityInput: "2",
  });

  const sampleLineA: SaleLine = createSaleLine({
    id: "line-1",
    snapshot: sampleSnapshotA,
  });

  const sampleItemB: CatalogItem = {
    id: "item-pen",
    businessId: businessIdB,
    name: "Ballpoint Pen",
    type: "product",
    hasVariants: false,
    allowFractionalQuantity: false,
    unitPriceKobo: 50_000,
    status: "active",
  };

  const sampleSnapshotB: SaleLineSnapshot = createSaleLineSnapshot({
    item: sampleItemB,
    quantityInput: "5",
  });

  const sampleLineB: SaleLine = createSaleLine({
    id: "line-b-1",
    snapshot: sampleSnapshotB,
  });

  // Variant item & rule setup for discount snapshot integrity tests
  const sampleVariantItem: CatalogItem = {
    id: "item-brochure",
    businessId: businessIdA,
    name: "Corporate Brochure",
    type: "product",
    categoryId: "cat-services",
    hasVariants: true,
    allowFractionalQuantity: false,
    status: "active",
  };

  const sampleVariant: CatalogVariant = {
    id: "var-glossy",
    businessId: businessIdA,
    catalogItemId: "item-brochure",
    name: "Glossy Finish",
    unitPriceKobo: 100_000, // ₦1,000
    status: "active",
  };

  const sampleRule: DiscountRule = {
    id: "rule-brochure-10",
    name: "10% Brochure Promotion",
    scope: { type: "variant", variantId: "var-glossy" },
    discount: { type: "percentage", basisPoints: 1000 },
    minQuantityUnits: 1 * QUANTITY_SCALE,
    maxQuantityUnits: 10 * QUANTITY_SCALE,
    enabled: true,
  };

  const fullPermissions: DiscountPermissions = {
    canApplyConfiguredDiscounts: true,
    canApplyNonMatchingRules: false,
    canApplyManualDiscounts: true,
    maxManualDiscountKobo: 500_000,
  };

  const sampleSnapshotWithRule: SaleLineSnapshot = createSaleLineSnapshot({
    item: sampleVariantItem,
    variant: sampleVariant,
    availableVariants: [sampleVariant],
    category: sampleCategory,
    quantityInput: "2",
  });

  const sampleLineWithRule: SaleLine = createSaleLine({
    id: "line-rule-1",
    snapshot: sampleSnapshotWithRule,
    discountSelection: {
      type: "rule",
      ruleId: "rule-brochure-10",
      permissions: fullPermissions,
      appliedByUserId: "user-mgr-1",
      appliedAt: "2026-11-23T10:00:00Z",
    },
    trustedRules: [sampleRule],
  });

  let repository: InMemorySalesRepository;

  beforeEach(() => {
    repository = new InMemorySalesRepository();
  });

  // --------------------------------------------------------------------------
  // 1. Draft Creation with Repository-Generated Sale Numbers
  // --------------------------------------------------------------------------
  describe("1. Draft Creation with Repository-Generated Sale Numbers", () => {
    it("generates sequential sale number, initializes version 1, and persists draft", async () => {
      const persisted = await repository.createDraft({
        draft: {
          id: "sale-draft-1",
          businessId: businessIdA,
          createdByUserId: "user-cashier-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
          notes: "Walk-in purchase",
        },
      });

      expect(persisted.id).toBe("sale-draft-1");
      expect(persisted.businessId).toBe(businessIdA);
      expect(persisted.saleNumber).toBe("SO-000001");
      expect(persisted.status).toBe("draft");
      expect(persisted.version).toBe(1);
      expect(persisted.lines).toHaveLength(1);
      expect(persisted.lines[0].id).toBe("line-1");
      expect(persisted.subtotalKobo).toBe(1_000_000);
      expect(persisted.totalKobo).toBe(1_000_000);
      expect(persisted.notes).toBe("Walk-in purchase");
    });

    it("rejects duplicate transaction ID for the same business", async () => {
      await repository.createDraft({
        draft: {
          id: "sale-duplicate",
          businessId: businessIdA,
          createdByUserId: "user-cashier-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      await expect(
        repository.createDraft({
          draft: {
            id: "sale-duplicate",
            businessId: businessIdA,
            createdByUserId: "user-cashier-1",
            createdAt: "2026-11-23T10:05:00Z",
            initialLines: [sampleLineA],
          },
        }),
      ).rejects.toThrow(DuplicateTransactionError);
    });
  });

  // --------------------------------------------------------------------------
  // 2. Per-Business Sequential Sale Numbering
  // --------------------------------------------------------------------------
  describe("2. Per-Business Sequential Sale Numbering", () => {
    it("allocates independent sequences for different businesses", async () => {
      const txA1 = await repository.createDraft({
        draft: {
          id: "tx-a1",
          businessId: businessIdA,
          createdByUserId: "cashier-a",
          createdAt: "2026-11-23T10:00:00Z",
        },
      });
      const txB1 = await repository.createDraft({
        draft: {
          id: "tx-b1",
          businessId: businessIdB,
          createdByUserId: "cashier-b",
          createdAt: "2026-11-23T10:00:00Z",
        },
      });
      const txA2 = await repository.createDraft({
        draft: {
          id: "tx-a2",
          businessId: businessIdA,
          createdByUserId: "cashier-a",
          createdAt: "2026-11-23T10:01:00Z",
        },
      });
      const txB2 = await repository.createDraft({
        draft: {
          id: "tx-b2",
          businessId: businessIdB,
          createdByUserId: "cashier-b",
          createdAt: "2026-11-23T10:01:00Z",
        },
      });

      expect(txA1.saleNumber).toBe("SO-000001");
      expect(txB1.saleNumber).toBe("SO-000001");
      expect(txA2.saleNumber).toBe("SO-000002");
      expect(txB2.saleNumber).toBe("SO-000002");
    });
  });

  // --------------------------------------------------------------------------
  // 3. Read Isolation & Defensive Deep Cloning
  // --------------------------------------------------------------------------
  describe("3. Read Isolation & Defensive Deep Cloning", () => {
    it("isolates internal stored state from caller mutations", async () => {
      await repository.createDraft({
        draft: {
          id: "tx-isolation",
          businessId: businessIdA,
          createdByUserId: "cashier-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const read1 = await repository.getById(businessIdA, "tx-isolation");
      expect(read1).not.toBeNull();

      // Attempting to mutate returned object throws TypeError because it is deeply frozen
      expect(() => {
        (read1!.lines[0] as unknown as { subtotalKobo: number }).subtotalKobo = 999_999;
      }).toThrow(TypeError);

      const read2 = await repository.getById(businessIdA, "tx-isolation");
      expect(read2!.lines).toHaveLength(1);
      expect(read2!.lines[0].subtotalKobo).toBe(1_000_000);
    });

    it("returns null when transaction does not exist", async () => {
      const result = await repository.getById(businessIdA, "non-existent");
      expect(result).toBeNull();
    });
  });

  // --------------------------------------------------------------------------
  // 4. Partitioned Listing & Filtering
  // --------------------------------------------------------------------------
  describe("4. Partitioned Listing & Filtering", () => {
    beforeEach(async () => {
      // Seed 3 transactions for business A
      await repository.createDraft({
        draft: {
          id: "tx-a1",
          businessId: businessIdA,
          createdByUserId: "cashier-1",
          createdAt: "2026-11-23T08:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const d2 = await repository.createDraft({
        draft: {
          id: "tx-a2",
          businessId: businessIdA,
          createdByUserId: "cashier-1",
          createdAt: "2026-11-23T09:00:00Z",
          initialLines: [sampleLineA],
        },
      });
      const c2 = completeSale(d2, {
        completedByUserId: "cashier-1",
        completedAt: "2026-11-23T09:30:00Z",
      });
      await repository.complete({ transaction: c2, expectedVersion: 1 });

      const d3 = await repository.createDraft({
        draft: {
          id: "tx-a3",
          businessId: businessIdA,
          createdByUserId: "cashier-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });
      const c3 = completeSale(d3, {
        completedByUserId: "cashier-1",
        completedAt: "2026-11-23T10:15:00Z",
      });
      const comp3 = await repository.complete({ transaction: c3, expectedVersion: 1 });
      const canc3 = cancelSale(comp3, {
        cancelledByUserId: "manager-1",
        cancelledAt: "2026-11-23T10:30:00Z",
        cancellationReason: "Test cancellation",
      });
      await repository.cancel({ transaction: canc3, expectedVersion: 2 });

      // Seed 1 transaction for business B
      await repository.createDraft({
        draft: {
          id: "tx-b1",
          businessId: businessIdB,
          createdByUserId: "cashier-2",
          createdAt: "2026-11-23T08:30:00Z",
          initialLines: [sampleLineB],
        },
      });
    });

    it("filters strictly by business partition", async () => {
      const listA = await repository.list({ businessId: businessIdA });
      expect(listA).toHaveLength(3);
      expect(listA.map((t) => t.id)).toEqual(["tx-a1", "tx-a2", "tx-a3"]);

      const listB = await repository.list({ businessId: businessIdB });
      expect(listB).toHaveLength(1);
      expect(listB[0].id).toBe("tx-b1");
    });

    it("filters by status", async () => {
      const drafts = await repository.list({ businessId: businessIdA, status: "draft" });
      expect(drafts).toHaveLength(1);
      expect(drafts[0].id).toBe("tx-a1");

      const completed = await repository.list({ businessId: businessIdA, status: "completed" });
      expect(completed).toHaveLength(1);
      expect(completed[0].id).toBe("tx-a2");

      const cancelled = await repository.list({ businessId: businessIdA, status: "cancelled" });
      expect(cancelled).toHaveLength(1);
      expect(cancelled[0].id).toBe("tx-a3");
    });

    it("filters by date range", async () => {
      const inRange = await repository.list({
        businessId: businessIdA,
        fromDate: "2026-11-23T08:30:00Z",
        toDate: "2026-11-23T09:30:00Z",
      });
      expect(inRange).toHaveLength(1);
      expect(inRange[0].id).toBe("tx-a2");
    });

    it("supports pagination with limit and offset", async () => {
      const page1 = await repository.list({ businessId: businessIdA, limit: 2, offset: 0 });
      expect(page1).toHaveLength(2);
      expect(page1[0].id).toBe("tx-a1");
      expect(page1[1].id).toBe("tx-a2");

      const page2 = await repository.list({ businessId: businessIdA, limit: 2, offset: 2 });
      expect(page2).toHaveLength(1);
      expect(page2[0].id).toBe("tx-a3");
    });
  });

  // --------------------------------------------------------------------------
  // 5. Repository Input Validation Errors
  // --------------------------------------------------------------------------
  describe("5. Repository Input Validation Errors", () => {
    it("rejects empty businessId with SalesInputValidationError", async () => {
      await expect(repository.getById("", "tx-1")).rejects.toThrow(SalesInputValidationError);
      await expect(repository.getById("   ", "tx-1")).rejects.toThrow(SalesInputValidationError);
      await expect(repository.list({ businessId: "" })).rejects.toThrow(SalesInputValidationError);
    });

    it("rejects empty transactionId with SalesInputValidationError", async () => {
      await expect(repository.getById(businessIdA, "")).rejects.toThrow(SalesInputValidationError);
    });

    it("rejects invalid limit values", async () => {
      await expect(repository.list({ businessId: businessIdA, limit: 0 })).rejects.toThrow(
        SalesInputValidationError,
      );
      await expect(repository.list({ businessId: businessIdA, limit: -5 })).rejects.toThrow(
        SalesInputValidationError,
      );
      await expect(repository.list({ businessId: businessIdA, limit: 101 })).rejects.toThrow(
        SalesInputValidationError,
      );
      await expect(repository.list({ businessId: businessIdA, limit: 1.5 })).rejects.toThrow(
        SalesInputValidationError,
      );
    });

    it("rejects invalid offset values", async () => {
      await expect(repository.list({ businessId: businessIdA, offset: -1 })).rejects.toThrow(
        SalesInputValidationError,
      );
      await expect(repository.list({ businessId: businessIdA, offset: 2.2 })).rejects.toThrow(
        SalesInputValidationError,
      );
    });

    it("rejects invalid calendar dates for fromDate and toDate", async () => {
      await expect(
        repository.list({ businessId: businessIdA, fromDate: "2026-02-31T00:00:00Z" }),
      ).rejects.toThrow(SalesInputValidationError);

      await expect(
        repository.list({ businessId: businessIdA, toDate: "not-a-timestamp" }),
      ).rejects.toThrow(SalesInputValidationError);
    });

    it("rejects inverted date ranges (fromDate > toDate)", async () => {
      await expect(
        repository.list({
          businessId: businessIdA,
          fromDate: "2026-11-23T12:00:00Z",
          toDate: "2026-11-23T08:00:00Z",
        }),
      ).rejects.toThrow(SalesInputValidationError);
    });

    it("rejects non-positive safe integer for expectedVersion", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-ver-val",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      await expect(
        repository.updateDraft({ transaction: draft, expectedVersion: 0 }),
      ).rejects.toThrow(SalesInputValidationError);
      await expect(
        repository.updateDraft({ transaction: draft, expectedVersion: -1 }),
      ).rejects.toThrow(SalesInputValidationError);
      await expect(
        repository.updateDraft({ transaction: draft, expectedVersion: 1.5 }),
      ).rejects.toThrow(SalesInputValidationError);
    });
  });

  // --------------------------------------------------------------------------
  // 6. Draft Update Lifecycle & Boundary Protection
  // --------------------------------------------------------------------------
  describe("6. Draft Update Lifecycle & Boundary Protection", () => {
    it("increments version and updates updatedAt on draft update", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-update-1",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T08:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      expect(draft.version).toBe(1);

      const line2 = createSaleLine({
        id: "line-2",
        snapshot: createSaleLineSnapshot({
          item: sampleItemA,
          category: sampleCategory,
          quantityInput: "1",
        }),
      });

      const updatedDraft = addLineToSale(draft, line2);

      const persisted = await repository.updateDraft({
        transaction: updatedDraft,
        expectedVersion: 1,
      });

      expect(persisted.version).toBe(2);
      expect(persisted.lines).toHaveLength(2);
      expect(persisted.subtotalKobo).toBe(1_500_000);
      expect(persisted.totalKobo).toBe(1_500_000);
    });

    it("rejects tampered totals and inconsistent lines that bypass the service", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-update-tampered",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T08:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const tamperedTotal: SaleTransaction = {
        ...draft,
        totalKobo: draft.totalKobo - 100_000,
      };
      await expect(
        repository.updateDraft({ transaction: tamperedTotal, expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(FinancialIntegrityViolationError);

      const inconsistentLine: SaleTransaction = {
        ...draft,
        lines: [{ ...draft.lines[0], lineTotalKobo: draft.lines[0].lineTotalKobo - 1_000 }],
      };
      await expect(
        repository.updateDraft({ transaction: inconsistentLine, expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(FinancialIntegrityViolationError);

      // A fully self-consistent repricing of a carried-over line is still rejected: draft
      // updates may add or remove lines, but never rewrite existing financial data.
      const repricedLine: SaleTransaction = {
        ...draft,
        lines: [
          {
            ...draft.lines[0],
            itemSnapshot: {
              ...draft.lines[0].itemSnapshot,
              unitPriceKobo: 400_000,
              subtotalKobo: 800_000,
            },
            subtotalKobo: 800_000,
            lineTotalKobo: 800_000,
          },
        ],
        subtotalKobo: 800_000,
        totalKobo: 800_000,
      };
      await expect(
        repository.updateDraft({ transaction: repricedLine, expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(FinancialIntegrityViolationError);

      // Stored draft is unchanged after both rejected attempts.
      const stored = await repository.getById(businessIdA, draft.id);
      expect(stored?.version).toBe(1);
      expect(stored?.totalKobo).toBe(draft.totalKobo);
    });

    it("rejects update on non-draft stored transaction", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-update-non-draft",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const completed = completeSale(draft, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:10:00Z",
      });
      await repository.complete({ transaction: completed, expectedVersion: 1 });

      await expect(
        repository.updateDraft({ transaction: draft, expectedVersion: 2 }),
      ).rejects.toThrow(InvalidTransactionStateError);
    });

    it("rejects attempts to bypass lifecycle by updating a draft to completed or cancelled status", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-update-bypass",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      // Attempt to change status to 'completed' through updateDraft
      const bypassedToCompleted: SaleTransaction = {
        ...draft,
        status: "completed",
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:05:00Z",
      };

      await expect(
        repository.updateDraft({ transaction: bypassedToCompleted, expectedVersion: 1 }),
      ).rejects.toThrow(InvalidTransactionStateError);

      // Attempt to change status to 'cancelled' through updateDraft
      const bypassedToCancelled: SaleTransaction = {
        ...draft,
        status: "cancelled",
        cancelledByUserId: "user-1",
        cancelledAt: "2026-11-23T10:05:00Z",
        cancellationReason: "Bypass reason",
      };

      await expect(
        repository.updateDraft({ transaction: bypassedToCancelled, expectedVersion: 1 }),
      ).rejects.toThrow(InvalidTransactionStateError);
    });
  });

  // --------------------------------------------------------------------------
  // 7. Completion Financial Integrity Enforcement & Discount Details
  // --------------------------------------------------------------------------
  describe("7. Completion Financial Integrity Enforcement & Discount Details", () => {
    it("completes successfully when lines and totals match stored draft", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-comp-valid",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const completed = completeSale(draft, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:30:00Z",
      });

      const persisted = await repository.complete({
        transaction: completed,
        expectedVersion: 1,
      });

      expect(persisted.status).toBe("completed");
      expect(persisted.version).toBe(2);
      expect(persisted.completedByUserId).toBe("user-1");
      expect(persisted.completedAt).toBe("2026-11-23T10:30:00Z");
    });

    it("rejects completion if line prices or quantities were tampered with", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-comp-tampered-line",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const completed = completeSale(draft, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:30:00Z",
      });

      const tamperedLines = [
        {
          ...completed.lines[0],
          subtotalKobo: 200_000,
        },
      ];
      const tamperedTx: SaleTransaction = {
        ...completed,
        lines: tamperedLines,
        subtotalKobo: 200_000,
        totalKobo: 200_000,
      };

      await expect(
        repository.complete({ transaction: tamperedTx, expectedVersion: 1 }),
      ).rejects.toThrow(FinancialIntegrityViolationError);
    });

    it("rejects completion if ruleName in discountApplied was tampered with", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-comp-tamper-rulename",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineWithRule],
        },
      });

      const completed = completeSale(draft, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:30:00Z",
      });

      const tamperedLine: SaleLine = {
        ...completed.lines[0],
        discountApplied: {
          ...completed.lines[0].discountApplied!,
          ruleName: "Tampered Rule Name",
        } as unknown as SaleLineDiscountSnapshot,
      };

      const tamperedTx: SaleTransaction = {
        ...completed,
        lines: [tamperedLine],
      };

      await expect(
        repository.complete({ transaction: tamperedTx, expectedVersion: 1 }),
      ).rejects.toThrow(FinancialIntegrityViolationError);
    });

    it("rejects completion if scope in discountApplied was tampered with", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-comp-tamper-scope",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineWithRule],
        },
      });

      const completed = completeSale(draft, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:30:00Z",
      });

      // Tamper with scope variantId
      const tamperedLine: SaleLine = {
        ...completed.lines[0],
        discountApplied: {
          ...completed.lines[0].discountApplied!,
          scope: { type: "variant", variantId: "var-other" },
        } as unknown as SaleLineDiscountSnapshot,
      };

      const tamperedTx: SaleTransaction = {
        ...completed,
        lines: [tamperedLine],
      };

      await expect(
        repository.complete({ transaction: tamperedTx, expectedVersion: 1 }),
      ).rejects.toThrow(FinancialIntegrityViolationError);
    });

    it("rejects completion if transaction totals were altered", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-comp-tampered-totals",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const completed = completeSale(draft, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:30:00Z",
      });

      const tamperedTx: SaleTransaction = {
        ...completed,
        totalKobo: 500_000,
      };

      await expect(
        repository.complete({ transaction: tamperedTx, expectedVersion: 1 }),
      ).rejects.toThrow(FinancialIntegrityViolationError);
    });
  });

  // --------------------------------------------------------------------------
  // 8. Cancellation Financial Integrity & Completed-Only Enforcement
  // --------------------------------------------------------------------------
  describe("8. Cancellation Financial Integrity & Completed-Only Enforcement", () => {
    it("cancels completed transaction while preserving financial contents and prior completion attribution", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-canc-valid",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const completed = completeSale(draft, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:15:00Z",
      });
      const persistedCompleted = await repository.complete({
        transaction: completed,
        expectedVersion: 1,
      });

      const cancelled = cancelSale(persistedCompleted, {
        cancelledByUserId: "manager-admin",
        cancelledAt: "2026-11-23T11:00:00Z",
        cancellationReason: "Defective item returned",
      });

      const persistedCancelled = await repository.cancel({
        transaction: cancelled,
        expectedVersion: 2,
      });

      expect(persistedCancelled.status).toBe("cancelled");
      expect(persistedCancelled.version).toBe(3);
      expect(persistedCancelled.completedByUserId).toBe("user-1");
      expect(persistedCancelled.completedAt).toBe("2026-11-23T10:15:00Z");
      expect(persistedCancelled.cancelledByUserId).toBe("manager-admin");
      expect(persistedCancelled.cancelledAt).toBe("2026-11-23T11:00:00Z");
      expect(persistedCancelled.cancellationReason).toBe("Defective item returned");
      expect(persistedCancelled.lines).toHaveLength(1);
      expect(persistedCancelled.totalKobo).toBe(1_000_000);
    });

    it("rejects cancellation of a draft transaction", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-canc-draft",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const fakeCancelled: SaleTransaction = {
        ...draft,
        status: "cancelled",
        cancelledByUserId: "manager-1",
        cancelledAt: "2026-11-23T10:30:00Z",
        cancellationReason: "Premature cancellation",
      };

      await expect(
        repository.cancel({ transaction: fakeCancelled, expectedVersion: 1 }),
      ).rejects.toThrow(InvalidTransactionStateError);
    });

    it("rejects cancellation of an already-cancelled transaction", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-canc-twice",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const completed = completeSale(draft, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:15:00Z",
      });
      const persistedComp = await repository.complete({
        transaction: completed,
        expectedVersion: 1,
      });

      const cancelled = cancelSale(persistedComp, {
        cancelledByUserId: "manager-1",
        cancelledAt: "2026-11-23T10:30:00Z",
        cancellationReason: "First cancel",
      });
      await repository.cancel({ transaction: cancelled, expectedVersion: 2 });

      await expect(
        repository.cancel({ transaction: cancelled, expectedVersion: 3 }),
      ).rejects.toThrow(InvalidTransactionStateError);
    });

    it("rejects cancellation if financial details were altered", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-canc-tamper-fin",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const completed = completeSale(draft, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:15:00Z",
      });
      const persistedCompleted = await repository.complete({
        transaction: completed,
        expectedVersion: 1,
      });

      const cancelled = cancelSale(persistedCompleted, {
        cancelledByUserId: "manager-admin",
        cancelledAt: "2026-11-23T11:00:00Z",
        cancellationReason: "Customer refund",
      });

      const tamperedCancelled: SaleTransaction = {
        ...cancelled,
        totalKobo: 0,
      };

      await expect(
        repository.cancel({ transaction: tamperedCancelled, expectedVersion: 2 }),
      ).rejects.toThrow(FinancialIntegrityViolationError);
    });

    it("rejects cancellation if completedByUserId attribution was altered", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-canc-tamper-attr",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const completed = completeSale(draft, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:15:00Z",
      });
      const persistedCompleted = await repository.complete({
        transaction: completed,
        expectedVersion: 1,
      });

      const cancelled = cancelSale(persistedCompleted, {
        cancelledByUserId: "manager-admin",
        cancelledAt: "2026-11-23T11:00:00Z",
        cancellationReason: "Customer refund",
      });

      const tamperedCancelled: SaleTransaction = {
        ...cancelled,
        completedByUserId: "attacker-user",
      };

      await expect(
        repository.cancel({ transaction: tamperedCancelled, expectedVersion: 2 }),
      ).rejects.toThrow(FinancialIntegrityViolationError);
    });
  });

  // --------------------------------------------------------------------------
  // 9. Optimistic Concurrency & Concurrent Competition Verification
  // --------------------------------------------------------------------------
  describe("9. Optimistic Concurrency & Concurrent Competition Verification", () => {
    it("rejects updateDraft with StaleVersionError on version mismatch", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-occ-update",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      await expect(
        repository.updateDraft({ transaction: draft, expectedVersion: 99 }),
      ).rejects.toThrow(StaleVersionError);
    });

    it("proves competing concurrent updateDraft requests result in exactly one winner and one StaleVersionError", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-conc-comp-update",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const line2 = createSaleLine({
        id: "line-conc-2",
        snapshot: createSaleLineSnapshot({
          item: sampleItemA,
          category: sampleCategory,
          quantityInput: "1",
        }),
      });
      const updateA = addLineToSale(draft, line2);

      const line3 = createSaleLine({
        id: "line-conc-3",
        snapshot: createSaleLineSnapshot({
          item: sampleItemA,
          category: sampleCategory,
          quantityInput: "2",
        }),
      });
      const updateB = addLineToSale(draft, line3);

      const results = await Promise.allSettled([
        repository.updateDraft({ transaction: updateA, expectedVersion: 1 }),
        repository.updateDraft({ transaction: updateB, expectedVersion: 1 }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(StaleVersionError);
    });

    it("proves competing concurrent complete requests result in exactly one winner and one StaleVersionError", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-conc-comp-complete",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const compA = completeSale(draft, { completedByUserId: "user-1", completedAt: "2026-11-23T10:10:00Z" });
      const compB = completeSale(draft, { completedByUserId: "user-2", completedAt: "2026-11-23T10:15:00Z" });

      const results = await Promise.allSettled([
        repository.complete({ transaction: compA, expectedVersion: 1 }),
        repository.complete({ transaction: compB, expectedVersion: 1 }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(StaleVersionError);
    });

    it("proves competing concurrent cancel requests result in exactly one winner and one StaleVersionError", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-conc-comp-cancel",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const comp = completeSale(draft, { completedByUserId: "user-1", completedAt: "2026-11-23T10:10:00Z" });
      const completedTx = await repository.complete({ transaction: comp, expectedVersion: 1 });

      const cancA = cancelSale(completedTx, {
        cancelledByUserId: "mgr-1",
        cancelledAt: "2026-11-23T10:20:00Z",
        cancellationReason: "Return A",
      });
      const cancB = cancelSale(completedTx, {
        cancelledByUserId: "mgr-2",
        cancelledAt: "2026-11-23T10:25:00Z",
        cancellationReason: "Return B",
      });

      const results = await Promise.allSettled([
        repository.cancel({ transaction: cancA, expectedVersion: 2 }),
        repository.cancel({ transaction: cancB, expectedVersion: 2 }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(StaleVersionError);
    });
  });

  // --------------------------------------------------------------------------
  // 10. Immutable Identity Enforcement
  // --------------------------------------------------------------------------
  describe("10. Immutable Identity Enforcement", () => {
    it("rejects mutation of id, businessId, saleNumber, createdAt, or createdByUserId", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-identity",
          businessId: businessIdA,
          createdByUserId: "user-original",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const tamperedSaleNumber: SaleTransaction = {
        ...draft,
        saleNumber: "SO-999999",
      };
      await expect(
        repository.updateDraft({ transaction: tamperedSaleNumber, expectedVersion: 1 }),
      ).rejects.toThrow(ImmutableIdentityViolationError);

      const tamperedCreatedAt: SaleTransaction = {
        ...draft,
        createdAt: "2026-11-23T10:05:00Z",
      };
      await expect(
        repository.updateDraft({ transaction: tamperedCreatedAt, expectedVersion: 1 }),
      ).rejects.toThrow(ImmutableIdentityViolationError);

      const tamperedCreatedBy: SaleTransaction = {
        ...draft,
        createdByUserId: "user-imposter",
      };
      await expect(
        repository.updateDraft({ transaction: tamperedCreatedBy, expectedVersion: 1 }),
      ).rejects.toThrow(ImmutableIdentityViolationError);
    });
  });

  // --------------------------------------------------------------------------
  // 11. Hardened Canonicalisation — Supported Types
  // --------------------------------------------------------------------------
  describe("11. Hardened Canonicalisation — Supported Types", () => {
    it("canonicalizes primitives and normalizes -0", () => {
      expect(canonicalizeJson(null)).toBe("null");
      expect(canonicalizeJson(true)).toBe("true");
      expect(canonicalizeJson(false)).toBe("false");
      expect(canonicalizeJson("hello")).toBe('"hello"');
      expect(canonicalizeJson(42)).toBe("42");
      expect(canonicalizeJson(3.14159)).toBe("3.14159");
      expect(canonicalizeJson(-0)).toBe("0");
    });

    it("sorts object keys lexicographically and preserves array order", () => {
      const obj1 = { z: 1, a: "test", m: [3, 1, 2] };
      const obj2 = { a: "test", m: [3, 1, 2], z: 1 };

      const canon1 = canonicalizeJson(obj1);
      const canon2 = canonicalizeJson(obj2);

      expect(canon1).toBe('{"a":"test","m":[3,1,2],"z":1}');
      expect(canon1).toBe(canon2);
      expect(computePayloadHash(obj1)).toBe(computePayloadHash(obj2));
    });

    it("accepts a shared object referenced by two different properties (DAG without cycles)", () => {
      const shared = { name: "shared-item", count: 42 };
      const payload = { first: shared, second: shared };

      const canonical = canonicalizeJson(payload);
      expect(canonical).toBe('{"first":{"count":42,"name":"shared-item"},"second":{"count":42,"name":"shared-item"}}');
      expect(computePayloadHash(payload)).toBe(computePayloadHash({ second: shared, first: shared }));
    });

    it("accepts a shared object nested inside arrays", () => {
      const shared = { id: "item-shared", active: true };
      const payload = [shared, { item: shared }, [shared]];

      const canonical = canonicalizeJson(payload);
      expect(canonical).toBe(
        '[{"active":true,"id":"item-shared"},{"item":{"active":true,"id":"item-shared"}},[{"active":true,"id":"item-shared"}]]',
      );
    });

    it("accepts normal dense arrays", () => {
      const dense = [1, "two", null, true, { a: "b" }];
      expect(canonicalizeJson(dense)).toBe('[1,"two",null,true,{"a":"b"}]');
    });
  });

  // --------------------------------------------------------------------------
  // 12. Hardened Canonicalisation — Rejected Types & Regression Tests
  // --------------------------------------------------------------------------
  describe("12. Hardened Canonicalisation — Rejected Types & Regression Tests", () => {
    it("strictly rejects undefined at root and when nested in plain objects and arrays", () => {
      expect(() => canonicalizeJson(undefined)).toThrow(SalesInputValidationError);
      expect(() => canonicalizeJson({ a: undefined })).toThrow(SalesInputValidationError);
      expect(() => canonicalizeJson({ nested: { b: undefined } })).toThrow(SalesInputValidationError);
      expect(() => canonicalizeJson([1, undefined, 2])).toThrow(SalesInputValidationError);
      expect(() => canonicalizeJson([{ ok: true }, { bad: undefined }])).toThrow(
        SalesInputValidationError,
      );

      // Verify computePayloadHash passes original payload without silent stripping
      expect(() => computePayloadHash({ a: undefined })).toThrow(SalesInputValidationError);
      expect(() => computePayloadHash({ deep: { target: undefined } })).toThrow(
        SalesInputValidationError,
      );
    });

    it("explicitly rejects sparse arrays rather than skipping holes", () => {
      const sparseWithHole = [1, , 3];
      expect(() => canonicalizeJson(sparseWithHole)).toThrow(SalesInputValidationError);
      expect(() => canonicalizeJson(sparseWithHole)).toThrow("Sparse arrays are not supported");

      const emptyHoles = new Array(3);
      expect(() => canonicalizeJson(emptyHoles)).toThrow(SalesInputValidationError);

      const nestedSparse = { list: [1, , 2] };
      expect(() => canonicalizeJson(nestedSparse)).toThrow(SalesInputValidationError);
    });

    it("rejects arrays containing explicit undefined", () => {
      const explicitUndefined = [1, undefined, 3];
      expect(() => canonicalizeJson(explicitUndefined)).toThrow(SalesInputValidationError);
      expect(() => canonicalizeJson(explicitUndefined)).toThrow("undefined is not supported");
    });

    it("rejects genuine circular references", () => {
      const circular: Record<string, unknown> = { name: "loop" };
      circular.self = circular;
      expect(() => canonicalizeJson(circular)).toThrow(SalesInputValidationError);
      expect(() => canonicalizeJson(circular)).toThrow("Circular reference detected");

      const indirectA: Record<string, unknown> = { name: "a" };
      const indirectB: Record<string, unknown> = { name: "b", a: indirectA };
      indirectA.b = indirectB;
      expect(() => canonicalizeJson(indirectA)).toThrow(SalesInputValidationError);
    });

    it("rejects non-plain objects, functions, and symbols", () => {
      expect(() => canonicalizeJson(new Map())).toThrow(SalesInputValidationError);
      expect(() => canonicalizeJson(new Set())).toThrow(SalesInputValidationError);
      expect(() => canonicalizeJson(/abc/)).toThrow(SalesInputValidationError);
      expect(() => canonicalizeJson(() => {})).toThrow(SalesInputValidationError);
      expect(() => canonicalizeJson(Symbol("sym"))).toThrow(SalesInputValidationError);

      class CustomClass {
        constructor(public val = 1) {}
      }
      expect(() => canonicalizeJson(new CustomClass())).toThrow(SalesInputValidationError);
    });
  });

  // --------------------------------------------------------------------------
  // 13. Deep Immutability Verification
  // --------------------------------------------------------------------------
  describe("13. Deep Immutability Verification", () => {
    it("ensures returned transactions and all nested properties are deeply frozen", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-deep-freeze",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineWithRule],
        },
      });

      // Verify root is frozen
      expect(Object.isFrozen(draft)).toBe(true);

      // Verify lines array is frozen
      expect(Object.isFrozen(draft.lines)).toBe(true);

      // Verify line object is frozen
      expect(Object.isFrozen(draft.lines[0])).toBe(true);

      // Verify itemSnapshot is frozen
      expect(Object.isFrozen(draft.lines[0].itemSnapshot)).toBe(true);

      // Verify discountApplied is frozen
      expect(Object.isFrozen(draft.lines[0].discountApplied)).toBe(true);

      // Verify scope inside discountApplied is frozen
      if (draft.lines[0].discountApplied?.source === "rule") {
        expect(Object.isFrozen(draft.lines[0].discountApplied.scope)).toBe(true);
      }

      // Verify mutations on root throw TypeError
      expect(() => {
        (draft as unknown as { status: string }).status = "completed";
      }).toThrow(TypeError);

      // Verify mutations on nested objects throw TypeError
      expect(() => {
        (draft.lines[0] as unknown as { subtotalKobo: number }).subtotalKobo = 999;
      }).toThrow(TypeError);

      // Verify getById also returns deeply frozen entity
      const fromGet = await repository.getById(businessIdA, "tx-deep-freeze");
      expect(Object.isFrozen(fromGet)).toBe(true);
      expect(Object.isFrozen(fromGet!.lines)).toBe(true);
      expect(Object.isFrozen(fromGet!.lines[0])).toBe(true);

      // Verify list returns deeply frozen entities
      const fromList = await repository.list({ businessId: businessIdA });
      expect(Object.isFrozen(fromList[0])).toBe(true);
      expect(Object.isFrozen(fromList[0].lines)).toBe(true);
    });
  });

  // --------------------------------------------------------------------------
  // 14. Deterministic Clock Boundary
  // --------------------------------------------------------------------------
  describe("14. Deterministic Clock Boundary", () => {
    it("records deterministic audit timestamps on version mutations using testable clock", async () => {
      let mockNow = "2026-11-23T08:00:00.000Z";
      const clockRepo = new InMemorySalesRepository(() => mockNow);

      const draft = await clockRepo.createDraft({
        draft: {
          id: "tx-clock-flow",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T08:00:00Z",
          initialLines: [sampleLineA],
        },
      });
      expect(draft.updatedAt).toBe("2026-11-23T08:00:00.000Z");
      expect(draft.version).toBe(1);

      // Advance clock for updateDraft
      mockNow = "2026-11-23T08:05:00.000Z";
      const line2 = createSaleLine({ id: "line-clk-2", snapshot: sampleSnapshotA });
      const draftWith2 = addLineToSale(draft, line2);
      const updated = await clockRepo.updateDraft({ transaction: draftWith2, expectedVersion: 1 });
      expect(updated.updatedAt).toBe("2026-11-23T08:05:00.000Z");
      expect(updated.version).toBe(2);

      // Advance clock for complete
      mockNow = "2026-11-23T08:10:00.000Z";
      const comp = completeSale(updated, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T08:10:00Z",
      });
      const completedTx = await clockRepo.complete({ transaction: comp, expectedVersion: 2 });
      expect(completedTx.updatedAt).toBe("2026-11-23T08:10:00.000Z");
      expect(completedTx.version).toBe(3);

      // Advance clock for cancel
      mockNow = "2026-11-23T08:15:00.000Z";
      const canc = cancelSale(completedTx, {
        cancelledByUserId: "mgr-1",
        cancelledAt: "2026-11-23T08:15:00Z",
        cancellationReason: "Defective item",
      });
      const cancelledTx = await clockRepo.cancel({ transaction: canc, expectedVersion: 3 });
      expect(cancelledTx.updatedAt).toBe("2026-11-23T08:15:00.000Z");
      expect(cancelledTx.version).toBe(4);
    });
  });

  // --------------------------------------------------------------------------
  // 15. Deterministic Idempotency (Exact Replay & Mismatch)
  // --------------------------------------------------------------------------
  describe("15. Deterministic Idempotency (Exact Replay & Mismatch)", () => {
    it("returns stored draft on identical createDraft replay without version bump", async () => {
      const draftInput = {
        id: "tx-idem-create",
        businessId: businessIdA,
        createdByUserId: "user-1",
        createdAt: "2026-11-23T10:00:00Z",
      };

      const res1 = await repository.createDraft({
        draft: draftInput,
        idempotencyKey: "idem-key-1",
      });

      const res2 = await repository.createDraft({
        draft: draftInput,
        idempotencyKey: "idem-key-1",
      });

      expect(res1.id).toBe(res2.id);
      expect(res1.saleNumber).toBe(res2.saleNumber);
      expect(res1.version).toBe(1);
      expect(res2.version).toBe(1);

      // Verify sequence counter was NOT incremented on replay
      const nextDraft = await repository.createDraft({
        draft: {
          id: "tx-idem-next",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:05:00Z",
        },
      });
      expect(nextDraft.saleNumber).toBe("SO-000002");
    });

    it("rejects createDraft with idempotencyKey if payload contains undefined", async () => {
      await expect(
        repository.createDraft({
          draft: {
            id: "tx-idem-bad",
            businessId: businessIdA,
            createdByUserId: "user-1",
            createdAt: "2026-11-23T10:00:00Z",
            notes: undefined, // Explicit undefined must be rejected
          },
          idempotencyKey: "idem-key-undef",
        }),
      ).rejects.toThrow(SalesInputValidationError);
    });

    it("rejects re-use of idempotency key with different payload", async () => {
      const input1 = {
        id: "tx-mismatch-1",
        businessId: businessIdA,
        createdByUserId: "user-1",
        createdAt: "2026-11-23T10:00:00Z",
      };

      await repository.createDraft({
        draft: input1,
        idempotencyKey: "key-shared-123",
      });

      const input2 = {
        id: "tx-mismatch-2", // Different payload
        businessId: businessIdA,
        createdByUserId: "user-1",
        createdAt: "2026-11-23T10:05:00Z",
      };

      await expect(
        repository.createDraft({
          draft: input2,
          idempotencyKey: "key-shared-123",
        }),
      ).rejects.toThrow(IdempotencyPayloadMismatchError);
    });
  });

  // --------------------------------------------------------------------------
  // 16. Multi-Tenant Partition Scoping
  // --------------------------------------------------------------------------
  describe("16. Multi-Tenant Partition Scoping", () => {
    it("prevents operations across different business partitions", async () => {
      const draftA = await repository.createDraft({
        draft: {
          id: "tx-partition-a",
          businessId: businessIdA,
          createdByUserId: "user-a",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      // Business B cannot get transaction of business A
      const crossRead = await repository.getById(businessIdB, "tx-partition-a");
      expect(crossRead).toBeNull();

      // Business B cannot update transaction of business A
      await expect(
        repository.updateDraft({
          transaction: {
            ...draftA,
            businessId: businessIdB, // Mismatched business partition
          },
          expectedVersion: 1,
        }),
      ).rejects.toThrow(UnauthorizedBusinessError);

      // Scoped listing for business B does not include business A transactions
      const listB = await repository.list({ businessId: businessIdB });
      expect(listB).toHaveLength(0);
    });
  });

  // --------------------------------------------------------------------------
  // 17. Collision-Safe Repository Keys with Delimiters
  // --------------------------------------------------------------------------
  describe("17. Collision-Safe Repository Keys with Delimiters", () => {
    it("ensures distinct business IDs and transaction IDs with colons do not collide", async () => {
      // Scenario that would collide under `${businessId}:${transactionId}`:
      // ("corp:sales", "001") vs ("corp", "sales:001") -> both would be "corp:sales:001"
      const tx1 = await repository.createDraft({
        draft: {
          id: "001",
          businessId: "corp:sales",
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
        },
      });

      const tx2 = await repository.createDraft({
        draft: {
          id: "sales:001",
          businessId: "corp",
          createdByUserId: "user-2",
          createdAt: "2026-11-23T10:05:00Z",
        },
      });

      expect(tx1.id).toBe("001");
      expect(tx1.businessId).toBe("corp:sales");

      expect(tx2.id).toBe("sales:001");
      expect(tx2.businessId).toBe("corp");

      // Verify getById accesses the exact respective records without collision
      const read1 = await repository.getById("corp:sales", "001");
      expect(read1).not.toBeNull();
      expect(read1!.createdByUserId).toBe("user-1");

      const read2 = await repository.getById("corp", "sales:001");
      expect(read2).not.toBeNull();
      expect(read2!.createdByUserId).toBe("user-2");

      // Cross reads return null
      expect(await repository.getById("corp:sales", "sales:001")).toBeNull();
      expect(await repository.getById("corp", "001")).toBeNull();

      // Scoped list returns only respective transactions
      const listCorpSales = await repository.list({ businessId: "corp:sales" });
      expect(listCorpSales).toHaveLength(1);
      expect(listCorpSales[0].id).toBe("001");

      const listCorp = await repository.list({ businessId: "corp" });
      expect(listCorp).toHaveLength(1);
      expect(listCorp[0].id).toBe("sales:001");
    });

    it("ensures idempotency keys with colons do not collide across business boundaries or operations", async () => {
      // ("biz:branch", "createDraft", "key:1") vs ("biz", "createDraft", "branch:key:1")
      const draftA = await repository.createDraft({
        draft: {
          id: "tx-colon-a",
          businessId: "biz:branch",
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
        },
        idempotencyKey: "key:1",
      });

      const draftB = await repository.createDraft({
        draft: {
          id: "tx-colon-b",
          businessId: "biz",
          createdByUserId: "user-2",
          createdAt: "2026-11-23T10:00:00Z",
        },
        idempotencyKey: "branch:key:1",
      });

      expect(draftA.id).toBe("tx-colon-a");
      expect(draftB.id).toBe("tx-colon-b");

      // Exact replay of draftA returns draftA without collision with draftB
      const replayA = await repository.createDraft({
        draft: {
          id: "tx-colon-a",
          businessId: "biz:branch",
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
        },
        idempotencyKey: "key:1",
      });
      expect(replayA.id).toBe("tx-colon-a");

      // Exact replay of draftB returns draftB without collision with draftA
      const replayB = await repository.createDraft({
        draft: {
          id: "tx-colon-b",
          businessId: "biz",
          createdByUserId: "user-2",
          createdAt: "2026-11-23T10:00:00Z",
        },
        idempotencyKey: "branch:key:1",
      });
      expect(replayB.id).toBe("tx-colon-b");
    });
  });

  // --------------------------------------------------------------------------
  // 18. Idempotency Lookup Contract
  // --------------------------------------------------------------------------
  describe("18. Idempotency Lookup Contract", () => {
    it("returns null when no record exists for the key", async () => {
      const record = await repository.getIdempotencyRecord({
        businessId: businessIdA,
        operation: IDEMPOTENCY_OPERATIONS.CREATE_DRAFT,
        key: "never-used",
      });
      expect(record).toBeNull();
    });

    it("returns the payload hash and resulting transaction for an existing createDraft key", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-lookup-draft",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
        idempotencyKey: "lookup-key",
        payloadHash: "explicit-hash-draft",
      });

      const record = await repository.getIdempotencyRecord({
        businessId: businessIdA,
        operation: IDEMPOTENCY_OPERATIONS.CREATE_DRAFT,
        key: "lookup-key",
      });

      expect(record).not.toBeNull();
      expect(record!.payloadHash).toBe("explicit-hash-draft");
      expect(record!.transaction.id).toBe(draft.id);
      expect(record!.transaction.version).toBe(1);
      expect(record!.transaction.lines).toHaveLength(1);
    });

    it("scopes records by operation, so a createDraft key is invisible to complete lookups", async () => {
      await repository.createDraft({
        draft: {
          id: "tx-lookup-scope-op",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
        },
        idempotencyKey: "shared-op-key",
        payloadHash: "hash-op",
      });

      expect(
        await repository.getIdempotencyRecord({
          businessId: businessIdA,
          operation: IDEMPOTENCY_OPERATIONS.COMPLETE,
          key: "shared-op-key",
        }),
      ).toBeNull();
    });

    it("scopes records by business partition", async () => {
      await repository.createDraft({
        draft: {
          id: "tx-lookup-scope-biz",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
        },
        idempotencyKey: "shared-biz-key",
        payloadHash: "hash-biz",
      });

      expect(
        await repository.getIdempotencyRecord({
          businessId: businessIdB,
          operation: IDEMPOTENCY_OPERATIONS.CREATE_DRAFT,
          key: "shared-biz-key",
        }),
      ).toBeNull();
    });

    it("scopes records by the exact key", async () => {
      await repository.createDraft({
        draft: {
          id: "tx-lookup-exact",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
        },
        idempotencyKey: "exact-key-1",
        payloadHash: "hash-exact-1",
      });

      expect(
        await repository.getIdempotencyRecord({
          businessId: businessIdA,
          operation: IDEMPOTENCY_OPERATIONS.CREATE_DRAFT,
          key: "exact-key-2",
        }),
      ).toBeNull();
    });

    it("returns a deep-cloned, immutable transaction that callers cannot mutate in place", async () => {
      await repository.createDraft({
        draft: {
          id: "tx-lookup-clone",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
        idempotencyKey: "clone-key",
        payloadHash: "hash-clone",
      });

      const record = await repository.getIdempotencyRecord({
        businessId: businessIdA,
        operation: IDEMPOTENCY_OPERATIONS.CREATE_DRAFT,
        key: "clone-key",
      });

      expect(Object.isFrozen(record!.transaction)).toBe(true);
      expect(Object.isFrozen(record!.transaction.lines[0])).toBe(true);
      expect(() => {
        (record!.transaction as { version: number }).version = 99;
      }).toThrow(TypeError);

      const stored = await repository.getById(businessIdA, "tx-lookup-clone");
      expect(stored!.version).toBe(1);
    });

    it("exposes completed and cancelled records created through their own operations", async () => {
      const draft = await repository.createDraft({
        draft: {
          id: "tx-lookup-lifecycle",
          businessId: businessIdA,
          createdByUserId: "user-1",
          createdAt: "2026-11-23T10:00:00Z",
          initialLines: [sampleLineA],
        },
      });

      const completedDomain = completeSale(draft, {
        completedByUserId: "user-1",
        completedAt: "2026-11-23T10:10:00Z",
      });
      const completed = await repository.complete({
        transaction: completedDomain,
        expectedVersion: 1,
        idempotencyKey: "lookup-complete",
        payloadHash: "hash-complete",
      });

      const completedRecord = await repository.getIdempotencyRecord({
        businessId: businessIdA,
        operation: IDEMPOTENCY_OPERATIONS.COMPLETE,
        key: "lookup-complete",
      });
      expect(completedRecord!.payloadHash).toBe("hash-complete");
      expect(completedRecord!.transaction.status).toBe("completed");
      expect(completedRecord!.transaction.version).toBe(completed.version);

      const cancelledDomain = cancelSale(completed, {
        cancelledByUserId: "mgr-1",
        cancelledAt: "2026-11-23T10:20:00Z",
        cancellationReason: "Returned",
      });
      const cancelled = await repository.cancel({
        transaction: cancelledDomain,
        expectedVersion: completed.version,
        idempotencyKey: "lookup-cancel",
        payloadHash: "hash-cancel",
      });

      const cancelledRecord = await repository.getIdempotencyRecord({
        businessId: businessIdA,
        operation: IDEMPOTENCY_OPERATIONS.CANCEL,
        key: "lookup-cancel",
      });
      expect(cancelledRecord!.payloadHash).toBe("hash-cancel");
      expect(cancelledRecord!.transaction.status).toBe("cancelled");
      expect(cancelledRecord!.transaction.version).toBe(cancelled.version);
      expect(cancelledRecord!.transaction.completedByUserId).toBe("user-1");
    });

    it("validates lookup parameters", async () => {
      await expect(
        repository.getIdempotencyRecord(undefined as never),
      ).rejects.toBeInstanceOf(SalesInputValidationError);

      await expect(
        repository.getIdempotencyRecord({
          businessId: "  ",
          operation: IDEMPOTENCY_OPERATIONS.CREATE_DRAFT,
          key: "k",
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);

      await expect(
        repository.getIdempotencyRecord({
          businessId: businessIdA,
          operation: "unknownOperation" as never,
          key: "k",
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);

      await expect(
        repository.getIdempotencyRecord({
          businessId: businessIdA,
          operation: IDEMPOTENCY_OPERATIONS.CREATE_DRAFT,
          key: "   ",
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });
  });
});
