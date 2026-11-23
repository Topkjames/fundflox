import { describe, expect, it } from "vitest";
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
  createCompletedSale,
  createDraftSale,
  createSaleLine,
  removeLineFromSale,
  SaleLine,
  SaleTransaction,
  validateIsoTimestamp,
  validateSaleTransaction,
} from "../../lib/sales/transactions";

describe("Sales Transaction Foundation", () => {
  const businessId = "biz-corp-1";
  const foreignBusinessId = "biz-alien-99";

  const sampleCategory: Category = {
    id: "cat-printing",
    businessId,
    name: "Printing Services",
    description: "Commercial printing",
    status: "active",
  };

  const sampleProductItem: CatalogItem = {
    id: "item-paper-a4",
    businessId,
    name: "A4 Paper Box (5 reams)",
    type: "product",
    categoryId: "cat-printing",
    hasVariants: false,
    allowFractionalQuantity: false,
    unitPriceKobo: 1_500_000, // ₦15,000
    status: "active",
  };

  const sampleServiceItem: CatalogItem = {
    id: "item-consulting",
    businessId,
    name: "IT Infrastructure Support",
    type: "service",
    hasVariants: false,
    allowFractionalQuantity: true, // Fractional hours permitted
    unitPriceKobo: 2_000_000,      // ₦20,000 / hour
    status: "active",
  };

  const sampleVariantItem: CatalogItem = {
    id: "item-brochure",
    businessId,
    name: "Custom Brochure",
    type: "product",
    categoryId: "cat-printing",
    hasVariants: true,
    allowFractionalQuantity: false,
    status: "active",
  };

  const variantGlossy: CatalogVariant = {
    id: "var-glossy",
    businessId,
    catalogItemId: "item-brochure",
    name: "Glossy 150gsm",
    unitPriceKobo: 50_000, // ₦500
    status: "active",
  };

  const foreignProductItem: CatalogItem = {
    id: "item-foreign",
    businessId: foreignBusinessId,
    name: "Foreign Product",
    type: "product",
    hasVariants: false,
    allowFractionalQuantity: false,
    unitPriceKobo: 100_000,
    status: "active",
  };

  // Base snapshot fixtures
  const paperSnapshot: SaleLineSnapshot = createSaleLineSnapshot({
    item: sampleProductItem,
    category: sampleCategory,
    quantityInput: "2", // 2 boxes = ₦30,000 (3,000,000 kobo)
  });

  const consultingSnapshot: SaleLineSnapshot = createSaleLineSnapshot({
    item: sampleServiceItem,
    quantityInput: "2.5000", // 2.5 hours = ₦50,000 (5,000,000 kobo)
  });

  const brochureSnapshot: SaleLineSnapshot = createSaleLineSnapshot({
    item: sampleVariantItem,
    category: sampleCategory,
    variant: variantGlossy,
    availableVariants: [variantGlossy],
    quantityInput: "100", // 100 copies = ₦50,000 (5,000,000 kobo)
  });

  const foreignSnapshot: SaleLineSnapshot = createSaleLineSnapshot({
    item: foreignProductItem,
    quantityInput: "1",
  });

  // Base discount rule fixtures
  const percentageRule: DiscountRule = {
    id: "rule-paper-10",
    name: "10% Paper Bulk Discount",
    enabled: true,
    scope: { type: "catalogItem", catalogItemId: "item-paper-a4" },
    discount: { type: "percentage", basisPoints: 1_000 }, // 10%
    minQuantityUnits: 2 * QUANTITY_SCALE,
    maxQuantityUnits: 10 * QUANTITY_SCALE,
  };

  const fixedRule: DiscountRule = {
    id: "rule-brochure-fixed",
    name: "₦5,000 Off Brochures",
    enabled: true,
    scope: { type: "variant", variantId: "var-glossy" },
    discount: { type: "fixed", amountKobo: 500_000 }, // ₦5,000
    minQuantityUnits: 50 * QUANTITY_SCALE,
  };

  const disabledRule: DiscountRule = {
    ...percentageRule,
    id: "rule-disabled",
    name: "Disabled Rule",
    enabled: false,
  };

  const fullPermissions: DiscountPermissions = {
    canApplyConfiguredDiscounts: true,
    canApplyNonMatchingRules: true,
    canApplyManualDiscounts: true,
    maxManualDiscountBasisPoints: 5_000, // 50%
    maxManualDiscountKobo: 1_000_000,    // ₦10,000
  };

  const basicPermissions: DiscountPermissions = {
    canApplyConfiguredDiscounts: true,
    canApplyNonMatchingRules: false, // Cannot override out-of-range quantity
    canApplyManualDiscounts: false,
  };

  const trustedRules = [percentageRule, fixedRule, disabledRule];

  describe("ISO 8601 Timestamp Validation", () => {
    it("accepts valid ISO 8601 UTC and offset timestamps", () => {
      expect(() => validateIsoTimestamp("2026-11-22T08:00:00Z", "test")).not.toThrow();
      expect(() => validateIsoTimestamp("2026-11-22T08:00:00.000Z", "test")).not.toThrow();
      expect(() => validateIsoTimestamp("2026-11-22T09:00:00+01:00", "test")).not.toThrow();
    });

    it("accepts valid leap-day timestamps and rejects invalid leap-day timestamps", () => {
      // 2024 is a leap year (29 days in Feb)
      expect(() => validateIsoTimestamp("2024-02-29T12:00:00Z", "test")).not.toThrow();
      // 2000 is a century leap year (divisible by 400)
      expect(() => validateIsoTimestamp("2000-02-29T12:00:00Z", "test")).not.toThrow();

      // 2023 is not a leap year (Feb has 28 days)
      expect(() => validateIsoTimestamp("2023-02-29T12:00:00Z", "test")).toThrow("valid calendar timestamp");
      // 2026 is not a leap year
      expect(() => validateIsoTimestamp("2026-02-29T12:00:00Z", "test")).toThrow("valid calendar timestamp");
      // 1900 is not a leap year (divisible by 100 but not 400)
      expect(() => validateIsoTimestamp("1900-02-29T12:00:00Z", "test")).toThrow("valid calendar timestamp");
    });

    it("rejects non-ISO or invalid calendar timestamps, including February 31", () => {
      expect(() => validateIsoTimestamp("not-a-timestamp", "test")).toThrow("valid ISO 8601 timestamp string");
      expect(() => validateIsoTimestamp("2026-11-22", "test")).toThrow("valid ISO 8601 timestamp string");
      expect(() => validateIsoTimestamp("2026-13-40T00:00:00Z", "test")).toThrow("valid calendar timestamp");

      // February 31 must be strictly rejected rather than rolling over to March 3
      expect(() => validateIsoTimestamp("2026-02-31T08:00:00Z", "test")).toThrow("valid calendar timestamp");

      // April 31 (April has 30 days)
      expect(() => validateIsoTimestamp("2026-04-31T12:00:00Z", "test")).toThrow("valid calendar timestamp");
    });
  });

  describe("Sale Line Creation & Discount Integration", () => {
    it("creates an un-discounted line cleanly with 0 discount", () => {
      const line: SaleLine = createSaleLine({
        id: "line-1",
        snapshot: paperSnapshot,
      });

      expect(line.id).toBe("line-1");
      expect(line.subtotalKobo).toBe(3_000_000); // ₦30,000
      expect(line.discountKobo).toBe(0);
      expect(line.lineTotalKobo).toBe(3_000_000);
      expect(line.discountApplied).toBeUndefined();
      expect(line.itemSnapshot.businessId).toBe(businessId);
    });

    it("applies a configured percentage discount rule with natural quantity match", () => {
      const line = createSaleLine({
        id: "line-2",
        snapshot: paperSnapshot, // 2 units matches minQuantityUnits (2)
        trustedRules,
        discountSelection: {
          type: "rule",
          ruleId: "rule-paper-10",
          permissions: basicPermissions,
          appliedByUserId: "user-cashier-1",
          appliedAt: "2026-11-22T08:15:00Z",
        },
      });

      // 10% of ₦30,000 = ₦3,000 (300,000 kobo)
      expect(line.discountKobo).toBe(300_000);
      expect(line.lineTotalKobo).toBe(2_700_000); // ₦27,000

      expect(line.discountApplied).toBeDefined();
      if (line.discountApplied?.source === "rule") {
        expect(line.discountApplied.ruleId).toBe("rule-paper-10");
        expect(line.discountApplied.ruleName).toBe("10% Paper Bulk Discount");
        expect(line.discountApplied.discountType).toBe("percentage");
        expect(line.discountApplied.configuredValue).toBe(1_000);
        expect(line.discountApplied.discountKobo).toBe(300_000);
        expect(line.discountApplied.appliedByUserId).toBe("user-cashier-1");
        expect(line.discountApplied.appliedAt).toBe("2026-11-22T08:15:00Z");
        expect(line.discountApplied.isQuantityOverride).toBe(false); // Natural match!
      }
    });

    it("applies a configured fixed discount deducted once per line (not scaled by quantity)", () => {
      const line = createSaleLine({
        id: "line-3",
        snapshot: brochureSnapshot, // 100 units = ₦50,000 (5,000,000 kobo)
        trustedRules,
        discountSelection: {
          type: "rule",
          ruleId: "rule-brochure-fixed", // ₦5,000 fixed
          permissions: basicPermissions,
          appliedByUserId: "user-cashier-1",
          appliedAt: "2026-11-22T08:16:00Z",
        },
      });

      // Fixed ₦5,000 deducted once per line
      expect(line.discountKobo).toBe(500_000);
      expect(line.lineTotalKobo).toBe(4_500_000); // ₦45,000
      expect(line.discountApplied?.source).toBe("rule");
    });

    it("audits an authorized quantity override when quantity is out of range", () => {
      // 1 unit of paper is below minQuantityUnits (2)
      const singlePaperSnapshot = createSaleLineSnapshot({
        item: sampleProductItem,
        category: sampleCategory,
        quantityInput: "1", // 1 unit = ₦15,000 (1,500,000 kobo)
      });

      const line = createSaleLine({
        id: "line-override",
        snapshot: singlePaperSnapshot,
        trustedRules,
        discountSelection: {
          type: "rule",
          ruleId: "rule-paper-10",
          permissions: fullPermissions, // Has canApplyNonMatchingRules: true
          appliedByUserId: "user-manager-1",
          appliedAt: "2026-11-22T08:17:00Z",
        },
      });

      // 10% of ₦15,000 = ₦1,500
      expect(line.discountKobo).toBe(150_000);
      expect(line.lineTotalKobo).toBe(1_350_000);
      expect(line.discountApplied?.source).toBe("rule");
      if (line.discountApplied?.source === "rule") {
        expect(line.discountApplied.isQuantityOverride).toBe(true); // Authorized override!
      }
    });

    it("rejects unauthorized quantity override when user lacks canApplyNonMatchingRules", () => {
      const singlePaperSnapshot = createSaleLineSnapshot({
        item: sampleProductItem,
        category: sampleCategory,
        quantityInput: "1",
      });

      expect(() =>
        createSaleLine({
          id: "line-rejected",
          snapshot: singlePaperSnapshot,
          trustedRules,
          discountSelection: {
            type: "rule",
            ruleId: "rule-paper-10",
            permissions: basicPermissions, // canApplyNonMatchingRules: false
            appliedByUserId: "user-cashier-1",
            appliedAt: "2026-11-22T08:18:00Z",
          },
        }),
      ).toThrow("User is not authorised to apply discount rules outside the matching quantity range.");
    });

    it("applies an authorized manual discount with required reason and attribution", () => {
      const line = createSaleLine({
        id: "line-manual",
        snapshot: consultingSnapshot, // ₦50,000
        discountSelection: {
          type: "manual",
          discount: { type: "percentage", basisPoints: 2_000 }, // 20% manual
          reason: "Loyal client seasonal discount",
          permissions: fullPermissions,
          appliedByUserId: "user-manager-1",
          appliedAt: "2026-11-22T08:19:00Z",
        },
      });

      // 20% of ₦50,000 = ₦10,000 (1,000,000 kobo)
      expect(line.discountKobo).toBe(1_000_000);
      expect(line.lineTotalKobo).toBe(4_000_000); // ₦40,000

      expect(line.discountApplied).toBeDefined();
      if (line.discountApplied?.source === "manual") {
        expect(line.discountApplied.discountType).toBe("percentage");
        expect(line.discountApplied.enteredValue).toBe(2_000);
        expect(line.discountApplied.discountKobo).toBe(1_000_000);
        expect(line.discountApplied.reason).toBe("Loyal client seasonal discount");
        expect(line.discountApplied.appliedByUserId).toBe("user-manager-1");
        expect(line.discountApplied.appliedAt).toBe("2026-11-22T08:19:00Z");
      }
    });

    it("rejects manual discount when reason is empty or whitespace", () => {
      expect(() =>
        createSaleLine({
          id: "line-manual-fail",
          snapshot: consultingSnapshot,
          discountSelection: {
            type: "manual",
            discount: { type: "fixed", amountKobo: 100_000 },
            reason: "   ", // Blank!
            permissions: fullPermissions,
            appliedByUserId: "user-manager-1",
            appliedAt: "2026-11-22T08:20:00Z",
          },
        }),
      ).toThrow("Manual discount reason must be a non-empty string.");
    });

    it("rejects rule discount when rule ID is not in trusted rule set", () => {
      expect(() =>
        createSaleLine({
          id: "line-unknown-rule",
          snapshot: paperSnapshot,
          trustedRules,
          discountSelection: {
            type: "rule",
            ruleId: "rule-unknown-xyz",
            permissions: fullPermissions,
            appliedByUserId: "user-cashier-1",
            appliedAt: "2026-11-22T08:21:00Z",
          },
        }),
      ).toThrow("Discount rule with id 'rule-unknown-xyz' not found in trusted rule set.");
    });

    it("rejects applying a disabled discount rule", () => {
      expect(() =>
        createSaleLine({
          id: "line-disabled-rule",
          snapshot: paperSnapshot,
          trustedRules,
          discountSelection: {
            type: "rule",
            ruleId: "rule-disabled",
            permissions: fullPermissions,
            appliedByUserId: "user-cashier-1",
            appliedAt: "2026-11-22T08:22:00Z",
          },
        }),
      ).toThrow("Cannot apply a disabled discount rule.");
    });

    it("rejects ambiguous discount rule resolution when multiple rules have the same ID", () => {
      const duplicateRules = [
        percentageRule,
        {
          ...percentageRule,
          name: "Ambiguous Duplicate Rule",
        },
      ];

      expect(() =>
        createSaleLine({
          id: "line-ambiguous-rule",
          snapshot: paperSnapshot,
          trustedRules: duplicateRules,
          discountSelection: {
            type: "rule",
            ruleId: "rule-paper-10",
            permissions: fullPermissions,
            appliedByUserId: "user-cashier-1",
            appliedAt: "2026-11-22T08:22:30Z",
          },
        }),
      ).toThrow(
        "Ambiguous discount rule resolution: multiple rules found with id 'rule-paper-10'.",
      );
    });
  });

  describe("Business Ownership & Cross-Business Isolation", () => {
    it("rejects adding a line from a different business to a draft sale", () => {
      const foreignLine = createSaleLine({
        id: "foreign-line-1",
        snapshot: foreignSnapshot, // businessId: "biz-alien-99"
      });

      const draft = createDraftSale({
        id: "sale-draft-1",
        businessId, // "biz-corp-1"
        saleNumber: "SAL-2026-0001",
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T08:30:00Z",
      });

      expect(() => addLineToSale(draft, foreignLine)).toThrow(
        "Sale line businessId does not match transaction businessId.",
      );
    });

    it("rejects initial lines with mismatched businessId during draft creation", () => {
      const foreignLine = createSaleLine({
        id: "foreign-line-1",
        snapshot: foreignSnapshot,
      });

      expect(() =>
        createDraftSale({
          id: "sale-draft-2",
          businessId,
          saleNumber: "SAL-2026-0002",
          createdByUserId: "user-cashier-1",
          createdAt: "2026-11-22T08:31:00Z",
          initialLines: [foreignLine],
        }),
      ).toThrow("Sale line businessId does not match transaction businessId.");
    });

    it("rejects cross-business lines in createCompletedSale", () => {
      const foreignLine = createSaleLine({
        id: "foreign-line-1",
        snapshot: foreignSnapshot,
      });

      expect(() =>
        createCompletedSale({
          id: "sale-completed-cross",
          businessId,
          saleNumber: "SAL-2026-0003",
          lines: [foreignLine],
          createdByUserId: "user-cashier-1",
          createdAt: "2026-11-22T08:32:00Z",
          completedByUserId: "user-cashier-1",
          completedAt: "2026-11-22T08:33:00Z",
        }),
      ).toThrow("Sale line businessId does not match transaction businessId.");
    });
  });

  describe("Draft Lifecycle & Composition", () => {
    it("creates an empty draft sale and updates totals when lines are added and removed", () => {
      const draft = createDraftSale({
        id: "sale-draft-comp",
        businessId,
        saleNumber: "SAL-2026-0004",
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T08:35:00Z",
      });

      expect(draft.status).toBe("draft");
      expect(draft.lines).toHaveLength(0);
      expect(draft.subtotalKobo).toBe(0);
      expect(draft.discountTotalKobo).toBe(0);
      expect(draft.totalKobo).toBe(0);

      // Add line 1: Paper (₦30,000 subtotal, ₦3,000 discount, ₦27,000 total)
      const line1 = createSaleLine({
        id: "line-paper",
        snapshot: paperSnapshot,
        trustedRules,
        discountSelection: {
          type: "rule",
          ruleId: "rule-paper-10",
          permissions: basicPermissions,
          appliedByUserId: "user-cashier-1",
          appliedAt: "2026-11-22T08:35:10Z",
        },
      });

      const draftWith1 = addLineToSale(draft, line1);
      expect(draftWith1.lines).toHaveLength(1);
      expect(draftWith1.subtotalKobo).toBe(3_000_000);
      expect(draftWith1.discountTotalKobo).toBe(300_000);
      expect(draftWith1.totalKobo).toBe(2_700_000);

      // Original draft is untouched (immutable)
      expect(draft.lines).toHaveLength(0);

      // Add line 2: Consulting (₦50,000 subtotal, 0 discount)
      const line2 = createSaleLine({
        id: "line-consulting",
        snapshot: consultingSnapshot,
      });

      const draftWith2 = addLineToSale(draftWith1, line2);
      expect(draftWith2.lines).toHaveLength(2);
      expect(draftWith2.subtotalKobo).toBe(8_000_000); // ₦80,000
      expect(draftWith2.discountTotalKobo).toBe(300_000);
      expect(draftWith2.totalKobo).toBe(7_700_000); // ₦77,000

      // Remove line 1
      const draftAfterRemoval = removeLineFromSale(draftWith2, "line-paper");
      expect(draftAfterRemoval.lines).toHaveLength(1);
      expect(draftAfterRemoval.lines[0].id).toBe("line-consulting");
      expect(draftAfterRemoval.subtotalKobo).toBe(5_000_000);
      expect(draftAfterRemoval.discountTotalKobo).toBe(0);
      expect(draftAfterRemoval.totalKobo).toBe(5_000_000);
    });

    it("rejects duplicate line ID additions", () => {
      const line1 = createSaleLine({
        id: "line-dup",
        snapshot: paperSnapshot,
      });

      const draft = createDraftSale({
        id: "sale-draft-dup",
        businessId,
        saleNumber: "SAL-2026-0005",
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T08:40:00Z",
        initialLines: [line1],
      });

      expect(() => addLineToSale(draft, line1)).toThrow("Line with id 'line-dup' already exists in this sale.");
    });

    it("rejects removing non-existent line ID", () => {
      const draft = createDraftSale({
        id: "sale-draft-notfound",
        businessId,
        saleNumber: "SAL-2026-0006",
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T08:41:00Z",
      });

      expect(() => removeLineFromSale(draft, "non-existent")).toThrow("Line with id 'non-existent' not found in this sale.");
    });
  });

  describe("Sale Completion & Invariants", () => {
    it("completes a draft sale and freezes it permanently", () => {
      const line1 = createSaleLine({
        id: "line-c1",
        snapshot: paperSnapshot,
      });

      const draft = createDraftSale({
        id: "sale-to-complete",
        businessId,
        saleNumber: "SAL-2026-0007",
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T08:45:00Z",
        initialLines: [line1],
      });

      const completed = completeSale(draft, {
        completedByUserId: "user-cashier-1",
        completedAt: "2026-11-22T08:46:00Z",
      });

      expect(completed.status).toBe("completed");
      expect(completed.completedByUserId).toBe("user-cashier-1");
      expect(completed.completedAt).toBe("2026-11-22T08:46:00Z");
      expect(completed.totalKobo).toBe(3_000_000);

      // Invariant check passes
      expect(() => validateSaleTransaction(completed)).not.toThrow();

      // Original draft remains in draft status
      expect(draft.status).toBe("draft");
    });

    it("creates a completed sale directly using in-memory factory", () => {
      const line1 = createSaleLine({
        id: "line-atomic-1",
        snapshot: paperSnapshot, // ₦30,000 subtotal, ₦3,000 discount
        trustedRules,
        discountSelection: {
          type: "rule",
          ruleId: "rule-paper-10",
          permissions: basicPermissions,
          appliedByUserId: "user-cashier-1",
          appliedAt: "2026-11-22T08:49:00Z",
        },
      });

      const line2 = createSaleLine({
        id: "line-atomic-2",
        snapshot: brochureSnapshot, // ₦50,000 subtotal, ₦5,000 discount
        trustedRules,
        discountSelection: {
          type: "rule",
          ruleId: "rule-brochure-fixed",
          permissions: basicPermissions,
          appliedByUserId: "user-cashier-1",
          appliedAt: "2026-11-22T08:49:10Z",
        },
      });

      const completed = createCompletedSale({
        id: "sale-atomic-complete",
        businessId,
        saleNumber: "SAL-2026-0008",
        lines: [line1, line2],
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T08:50:00Z",
        completedByUserId: "user-cashier-1",
        completedAt: "2026-11-22T08:50:05Z",
        notes: "Corporate bundle order",
      });

      expect(completed.status).toBe("completed");
      expect(completed.subtotalKobo).toBe(8_000_000); // ₦80,000
      expect(completed.discountTotalKobo).toBe(800_000); // ₦8,000 (3,000 + 5,000)
      expect(completed.totalKobo).toBe(7_200_000); // ₦72,000

      // Invariant: totalKobo === sum of line totals (27,000 + 45,000 = 72,000)
      const lineTotalsSum = completed.lines.reduce((s, l) => s + l.lineTotalKobo, 0);
      expect(completed.totalKobo).toBe(lineTotalsSum);
    });

    it("handles a valid 100% discount producing a zero line total and zero sale total without violating invariants", () => {
      const hundredPercentRule: DiscountRule = {
        id: "rule-full-comp",
        name: "100% Complimentary",
        enabled: true,
        scope: { type: "catalogItem", catalogItemId: "item-paper-a4" },
        discount: { type: "percentage", basisPoints: 10_000 }, // 100%
      };

      const lineFree = createSaleLine({
        id: "line-free",
        snapshot: paperSnapshot, // ₦30,000 subtotal
        trustedRules: [hundredPercentRule],
        discountSelection: {
          type: "rule",
          ruleId: "rule-full-comp",
          permissions: fullPermissions,
          appliedByUserId: "user-manager-1",
          appliedAt: "2026-11-22T08:52:00Z",
        },
      });

      expect(lineFree.subtotalKobo).toBe(3_000_000);
      expect(lineFree.discountKobo).toBe(3_000_000);
      expect(lineFree.lineTotalKobo).toBe(0);

      const completedFreeSale = createCompletedSale({
        id: "sale-zero-total",
        businessId,
        saleNumber: "SAL-2026-0008-ZERO",
        lines: [lineFree],
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T08:52:00Z",
        completedByUserId: "user-manager-1",
        completedAt: "2026-11-22T08:52:05Z",
      });

      expect(completedFreeSale.subtotalKobo).toBe(3_000_000);
      expect(completedFreeSale.discountTotalKobo).toBe(3_000_000);
      expect(completedFreeSale.totalKobo).toBe(0);

      expect(() => validateSaleTransaction(completedFreeSale)).not.toThrow();
    });

    it("rejects duplicate line IDs in createCompletedSale", () => {
      const line1 = createSaleLine({
        id: "line-dup-comp",
        snapshot: paperSnapshot,
      });

      expect(() =>
        createCompletedSale({
          id: "sale-dup-lines",
          businessId,
          saleNumber: "SAL-2026-0010-DUP",
          lines: [line1, line1], // Duplicate line ID!
          createdByUserId: "user-cashier-1",
          createdAt: "2026-11-22T08:55:00Z",
          completedByUserId: "user-cashier-1",
          completedAt: "2026-11-22T08:56:00Z",
        }),
      ).toThrow("Duplicate line id 'line-dup-comp' in sale lines.");
    });

    it("rejects completing a sale with 0 lines", () => {
      const emptyDraft = createDraftSale({
        id: "sale-empty-draft",
        businessId,
        saleNumber: "SAL-2026-0009",
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T08:55:00Z",
      });

      expect(() =>
        completeSale(emptyDraft, {
          completedByUserId: "user-cashier-1",
          completedAt: "2026-11-22T08:56:00Z",
        }),
      ).toThrow("Completed sale requires at least one sale line.");

      expect(() =>
        createCompletedSale({
          id: "sale-empty-direct",
          businessId,
          saleNumber: "SAL-2026-0010",
          lines: [],
          createdByUserId: "user-cashier-1",
          createdAt: "2026-11-22T08:55:00Z",
          completedByUserId: "user-cashier-1",
          completedAt: "2026-11-22T08:56:00Z",
        }),
      ).toThrow("Completed sale requires at least one sale line.");
    });

    it("rejects completing when completedAt is earlier than createdAt", () => {
      const line1 = createSaleLine({
        id: "line-time-1",
        snapshot: paperSnapshot,
      });

      const draft = createDraftSale({
        id: "sale-time-draft",
        businessId,
        saleNumber: "SAL-2026-0011",
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T09:00:00Z",
        initialLines: [line1],
      });

      expect(() =>
        completeSale(draft, {
          completedByUserId: "user-cashier-1",
          completedAt: "2026-11-22T08:59:00Z", // 1 minute before creation!
        }),
      ).toThrow("completedAt must not be earlier than createdAt.");
    });

    it("disallows adding or removing lines from a completed sale", () => {
      const line1 = createSaleLine({
        id: "line-fixed-1",
        snapshot: paperSnapshot,
      });

      const completed = createCompletedSale({
        id: "sale-fixed-complete",
        businessId,
        saleNumber: "SAL-2026-0012",
        lines: [line1],
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T09:05:00Z",
        completedByUserId: "user-cashier-1",
        completedAt: "2026-11-22T09:05:30Z",
      });

      const line2 = createSaleLine({
        id: "line-fixed-2",
        snapshot: consultingSnapshot,
      });

      expect(() => addLineToSale(completed, line2)).toThrow("Cannot add lines to a sale in 'completed' status.");
      expect(() => removeLineFromSale(completed, "line-fixed-1")).toThrow("Cannot remove lines from a sale in 'completed' status.");
    });
  });

  describe("Auditable Cancellation Workflow", () => {
    it("cancels a completed sale preserving original financial details and lines", () => {
      const line1 = createSaleLine({
        id: "line-canc-1",
        snapshot: paperSnapshot,
        trustedRules,
        discountSelection: {
          type: "rule",
          ruleId: "rule-paper-10",
          permissions: basicPermissions,
          appliedByUserId: "user-cashier-1",
          appliedAt: "2026-11-22T09:10:00Z",
        },
      });

      const completed = createCompletedSale({
        id: "sale-to-cancel",
        businessId,
        saleNumber: "SAL-2026-0013",
        lines: [line1],
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T09:10:00Z",
        completedByUserId: "user-cashier-1",
        completedAt: "2026-11-22T09:11:00Z",
        notes: "Customer paid with cash",
      });

      const cancelled = cancelSale(completed, {
        cancelledByUserId: "user-manager-1",
        cancelledAt: "2026-11-22T09:30:00Z",
        cancellationReason: "Customer returned goods immediately before leaving",
      });

      // Verify cancellation state
      expect(cancelled.status).toBe("cancelled");
      expect(cancelled.cancelledByUserId).toBe("user-manager-1");
      expect(cancelled.cancelledAt).toBe("2026-11-22T09:30:00Z");
      expect(cancelled.cancellationReason).toBe("Customer returned goods immediately before leaving");

      // Verify preservation of ALL original financial figures
      expect(cancelled.id).toBe("sale-to-cancel");
      expect(cancelled.businessId).toBe(businessId);
      expect(cancelled.saleNumber).toBe("SAL-2026-0013");
      expect(cancelled.subtotalKobo).toBe(3_000_000);
      expect(cancelled.discountTotalKobo).toBe(300_000);
      expect(cancelled.totalKobo).toBe(2_700_000);
      expect(cancelled.createdByUserId).toBe("user-cashier-1");
      expect(cancelled.createdAt).toBe("2026-11-22T09:10:00Z");
      expect(cancelled.completedByUserId).toBe("user-cashier-1");
      expect(cancelled.completedAt).toBe("2026-11-22T09:11:00Z");
      expect(cancelled.lines).toHaveLength(1);
      expect(cancelled.lines[0].lineTotalKobo).toBe(2_700_000);

      // Original completed sale remains untouched and in 'completed' status
      expect(completed.status).toBe("completed");
      expect(completed.cancelledByUserId).toBeUndefined();

      // Invariant validator accepts cancelled sale
      expect(() => validateSaleTransaction(cancelled)).not.toThrow();
    });

    it("rejects cancelling a draft sale", () => {
      const draft = createDraftSale({
        id: "sale-draft-canc-fail",
        businessId,
        saleNumber: "SAL-2026-0014",
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T09:35:00Z",
      });

      expect(() =>
        cancelSale(draft, {
          cancelledByUserId: "user-manager-1",
          cancelledAt: "2026-11-22T09:36:00Z",
          cancellationReason: "Discarding draft",
        }),
      ).toThrow("Cannot cancel a draft sale.");
    });

    it("rejects cancelling an already cancelled sale", () => {
      const line1 = createSaleLine({
        id: "line-double-canc",
        snapshot: paperSnapshot,
      });

      const completed = createCompletedSale({
        id: "sale-double-canc",
        businessId,
        saleNumber: "SAL-2026-0015",
        lines: [line1],
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T09:40:00Z",
        completedByUserId: "user-cashier-1",
        completedAt: "2026-11-22T09:41:00Z",
      });

      const cancelled = cancelSale(completed, {
        cancelledByUserId: "user-manager-1",
        cancelledAt: "2026-11-22T09:45:00Z",
        cancellationReason: "First cancellation",
      });

      expect(() =>
        cancelSale(cancelled, {
          cancelledByUserId: "user-manager-1",
          cancelledAt: "2026-11-22T09:50:00Z",
          cancellationReason: "Second cancellation attempt",
        }),
      ).toThrow("Sale has already been cancelled.");
    });

    it("rejects cancelling when cancelledAt is earlier than completedAt", () => {
      const line1 = createSaleLine({
        id: "line-time-canc",
        snapshot: paperSnapshot,
      });

      const completed = createCompletedSale({
        id: "sale-time-canc",
        businessId,
        saleNumber: "SAL-2026-0016",
        lines: [line1],
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T09:50:00Z",
        completedByUserId: "user-cashier-1",
        completedAt: "2026-11-22T09:55:00Z",
      });

      expect(() =>
        cancelSale(completed, {
          cancelledByUserId: "user-manager-1",
          cancelledAt: "2026-11-22T09:54:00Z", // 1 minute before completion!
          cancellationReason: "Time machine test",
        }),
      ).toThrow("cancelledAt must not be earlier than completedAt.");
    });
  });

  describe("Deep Immutability & Protection Against Mutation", () => {
    it("enforces deep immutability at root, line, snapshot, and discount levels", () => {
      const line1 = createSaleLine({
        id: "line-deep-1",
        snapshot: paperSnapshot,
        trustedRules,
        discountSelection: {
          type: "rule",
          ruleId: "rule-paper-10",
          permissions: basicPermissions,
          appliedByUserId: "user-cashier-1",
          appliedAt: "2026-11-22T10:00:00Z",
        },
      });

      const completed = createCompletedSale({
        id: "sale-deep-freeze",
        businessId,
        saleNumber: "SAL-2026-0017",
        lines: [line1],
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T10:00:00Z",
        completedByUserId: "user-cashier-1",
        completedAt: "2026-11-22T10:01:00Z",
      });

      // 1. Root level mutation throws
      expect(() => {
        (completed as unknown as Record<string, unknown>).totalKobo = 0;
      }).toThrow();

      // 2. Lines array mutation throws
      expect(() => {
        (completed.lines as unknown as SaleLine[]).push(line1);
      }).toThrow();

      // 3. Line level mutation throws
      expect(() => {
        (completed.lines[0] as unknown as Record<string, unknown>).lineTotalKobo = 0;
      }).toThrow();

      // 4. Item snapshot mutation throws
      expect(() => {
        (completed.lines[0].itemSnapshot as unknown as Record<string, unknown>).unitPriceKobo = 0;
      }).toThrow();

      // 5. Discount applied mutation throws
      expect(() => {
        (completed.lines[0].discountApplied as unknown as Record<string, unknown>).discountKobo = 0;
      }).toThrow();

      // 6. Nested scope mutation throws
      expect(() => {
        if (completed.lines[0].discountApplied?.source === "rule") {
          (completed.lines[0].discountApplied.scope as unknown as Record<string, unknown>).type = "business";
        }
      }).toThrow();
    });

    it("does not mutate or freeze caller-owned original objects unexpectedly", () => {
      // Caller owns an unfrozen object structure
      const mutableSnapshot: SaleLineSnapshot = {
        ...paperSnapshot,
      };

      expect(Object.isFrozen(mutableSnapshot)).toBe(false);

      // Create line using mutableSnapshot
      const line = createSaleLine({
        id: "line-cloned-test",
        snapshot: mutableSnapshot,
      });

      // Transaction's line is frozen
      expect(Object.isFrozen(line)).toBe(true);
      expect(Object.isFrozen(line.itemSnapshot)).toBe(true);

      // Caller's original snapshot remains unfrozen and untouched!
      expect(Object.isFrozen(mutableSnapshot)).toBe(false);
      (mutableSnapshot as { unitPriceKobo: number }).unitPriceKobo = 999;
      expect(line.itemSnapshot.unitPriceKobo).toBe(1_500_000); // Protected!
    });
  });

  describe("Deep Invariant Validation (validateSaleTransaction)", () => {
    it("rejects draft with completion metadata", () => {
      const draft = createDraftSale({
        id: "sale-draft-invalid",
        businessId,
        saleNumber: "SAL-2026-0018",
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T10:10:00Z",
      });

      const invalidDraft = {
        ...draft,
        completedByUserId: "user-cashier-1", // Prohibited on draft!
      };

      expect(() => validateSaleTransaction(invalidDraft as unknown as SaleTransaction)).toThrow(
        "Draft sale must not define completion metadata.",
      );
    });

    it("rejects completed sale with cancellation metadata", () => {
      const line1 = createSaleLine({ id: "line-inv-1", snapshot: paperSnapshot });
      const completed = createCompletedSale({
        id: "sale-inv-comp",
        businessId,
        saleNumber: "SAL-2026-0019",
        lines: [line1],
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T10:15:00Z",
        completedByUserId: "user-cashier-1",
        completedAt: "2026-11-22T10:16:00Z",
      });

      const invalidCompleted = {
        ...completed,
        cancelledByUserId: "user-manager-1", // Prohibited on completed!
      };

      expect(() => validateSaleTransaction(invalidCompleted as unknown as SaleTransaction)).toThrow(
        "Completed sale must not define cancellation metadata.",
      );
    });

    it("rejects tampered totalKobo in completed sale", () => {
      const line1 = createSaleLine({ id: "line-inv-2", snapshot: paperSnapshot });
      const completed = createCompletedSale({
        id: "sale-inv-tamper",
        businessId,
        saleNumber: "SAL-2026-0020",
        lines: [line1],
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T10:20:00Z",
        completedByUserId: "user-cashier-1",
        completedAt: "2026-11-22T10:21:00Z",
      });

      const tamperedTotal = {
        ...completed,
        totalKobo: 100, // Spoofed from 3,000,000!
      };

      expect(() => validateSaleTransaction(tamperedTotal as unknown as SaleTransaction)).toThrow(
        "Sale totalKobo (100) does not match calculateFinalSaleTotal (3000000).",
      );
    });

    it("rejects tampered line discount or subtotal mismatch", () => {
      const line1 = createSaleLine({ id: "line-inv-3", snapshot: paperSnapshot });
      const tamperedLine = {
        ...line1,
        subtotalKobo: 999, // Mismatched with itemSnapshot.subtotalKobo (3,000,000)!
      };

      const completed = createCompletedSale({
        id: "sale-inv-line-tamper",
        businessId,
        saleNumber: "SAL-2026-0021",
        lines: [line1],
        createdByUserId: "user-cashier-1",
        createdAt: "2026-11-22T10:25:00Z",
        completedByUserId: "user-cashier-1",
        completedAt: "2026-11-22T10:26:00Z",
      });

      const tamperedSale = {
        ...completed,
        lines: [tamperedLine],
      };

      expect(() => validateSaleTransaction(tamperedSale as unknown as SaleTransaction)).toThrow(
        "subtotalKobo (999) does not match snapshot subtotalKobo (3000000)",
      );
    });
  });
});
