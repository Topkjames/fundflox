import { beforeEach, describe, expect, it } from "vitest";
import type { CatalogItem, CatalogVariant } from "../../lib/catalogue/catalog";
import type { DiscountPermissions, DiscountRule } from "../../lib/finance/discountRules";
import { QUANTITY_SCALE } from "../../lib/finance/sales";
import {
  EmptyDraftCompletionError,
  IdempotencyPayloadMismatchError,
  InvalidTransactionStateError,
  SalesInputValidationError,
  StaleVersionError,
  TransactionNotFoundError,
  UnauthorizedActorError,
} from "../../lib/sales/errors";
import type {
  CancelSaleRepositoryParams,
  CompleteSaleRepositoryParams,
  CreateDraftSaleRepositoryParams,
  IdempotencyLookupParams,
  ListSalesRepositoryParams,
  PersistedIdempotencyRecord,
  PersistedSaleTransaction,
  SalesRepository,
  UpdateDraftSaleRepositoryParams,
} from "../../lib/sales/repository";
import { InMemorySalesRepository } from "../../lib/sales/adapters/inMemorySalesRepository";
import {
  SalesService,
  type CatalogueItemDetails,
  type CatalogueProvider,
  type DiscountRuleProvider,
  type ListSalesParams,
  type SaleLineIntent,
  type SalesOperationalPermissions,
  type SalesRequestContext,
} from "../../lib/sales/service";

const businessId = "biz-alpha";
const otherBusinessId = "biz-beta";

const paperItem: CatalogItem = {
  id: "item-paper",
  businessId,
  name: "A4 Printing Paper",
  type: "product",
  hasVariants: false,
  allowFractionalQuantity: false,
  unitPriceKobo: 500_000,
  status: "active",
};

const brochureItem: CatalogItem = {
  id: "item-brochure",
  businessId,
  name: "Corporate Brochure",
  type: "product",
  hasVariants: true,
  allowFractionalQuantity: false,
  status: "active",
};

const glossyVariant: CatalogVariant = {
  id: "var-glossy",
  businessId,
  catalogItemId: "item-brochure",
  name: "Glossy Finish",
  unitPriceKobo: 100_000,
  status: "active",
};

const matteVariant: CatalogVariant = {
  id: "var-matte",
  businessId,
  catalogItemId: "item-brochure",
  name: "Matte Finish",
  unitPriceKobo: 120_000,
  status: "disabled",
};

const paperRule: DiscountRule = {
  id: "rule-paper-10",
  name: "Paper 10% Off",
  enabled: true,
  discount: { type: "percentage", basisPoints: 1000 },
  scope: { type: "catalogItem", catalogItemId: "item-paper" },
};

const glossyRule: DiscountRule = {
  id: "rule-glossy-2k",
  name: "Glossy Flat Discount",
  enabled: true,
  discount: { type: "fixed", amountKobo: 20_000 },
  scope: { type: "variant", variantId: "var-glossy" },
};

const allOperationalPermissions: SalesOperationalPermissions = {
  canCreateDraft: true,
  canUpdateDraft: true,
  canCompleteSale: true,
  canCancelSale: true,
  canViewSales: true,
};

const fullDiscountPermissions: DiscountPermissions = {
  canApplyConfiguredDiscounts: true,
  canApplyNonMatchingRules: true,
  canApplyManualDiscounts: true,
  maxManualDiscountBasisPoints: 2000,
  maxManualDiscountKobo: 100_000,
};

function makeContext(
  overrides: Partial<SalesRequestContext> = {},
  operationalOverrides: Partial<SalesOperationalPermissions> = {},
): SalesRequestContext {
  return {
    userId: "cashier-a",
    businessId,
    operationalPermissions: { ...allOperationalPermissions, ...operationalOverrides },
    discountPermissions: { ...fullDiscountPermissions },
    ...overrides,
  };
}

class FakeCatalogueProvider implements CatalogueProvider {
  readonly detailsById = new Map<string, CatalogueItemDetails>();
  readonly calls: Array<{ businessId: string; catalogItemId: string }> = [];

  async getItemDetails(
    requestedBusinessId: string,
    catalogItemId: string,
  ): Promise<CatalogueItemDetails | null> {
    this.calls.push({ businessId: requestedBusinessId, catalogItemId });
    return this.detailsById.get(catalogItemId) ?? null;
  }
}

class FakeDiscountRuleProvider implements DiscountRuleProvider {
  rules: readonly DiscountRule[] = [];
  calls = 0;

  async getActiveRules(): Promise<readonly DiscountRule[]> {
    this.calls += 1;
    return this.rules;
  }
}

/**
 * Deterministic interleaving barrier. Every participant reads shared repository state,
 * then parks here until all N participants have read. Only then do the read-modify-write
 * sequences resume, which guarantees each operation acts on the same stale version.
 *
 * This is real interleaving (both operations hold pre-write state); it is not sequential
 * Promise.all execution over operations that never overlap.
 */
class InterleavingGate {
  private arrivals = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly parties: number) {}

  async arrive(): Promise<void> {
    this.arrivals += 1;
    if (this.arrivals >= this.parties) {
      const pending = [...this.waiting];
      this.waiting.length = 0;
      for (const release of pending) {
        release();
      }
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiting.push(resolve);
    });
  }
}

type GatePoint = "getById" | "getIdempotencyRecord";

/**
 * Repository decorator that parks configured read operations on an InterleavingGate after
 * the value has been read, so concurrent callers provably observe the same version.
 */
class InterleavedSalesRepository implements SalesRepository {
  constructor(
    private readonly inner: SalesRepository,
    private readonly gate: InterleavingGate,
    private readonly gatePoint: GatePoint,
  ) {}

  private async waitIfGated(point: GatePoint): Promise<void> {
    if (point === this.gatePoint) {
      await this.gate.arrive();
    }
  }

  async createDraft(
    params: CreateDraftSaleRepositoryParams,
  ): Promise<PersistedSaleTransaction> {
    return this.inner.createDraft(params);
  }

  async getById(
    requestedBusinessId: string,
    transactionId: string,
  ): Promise<PersistedSaleTransaction | null> {
    const record = await this.inner.getById(requestedBusinessId, transactionId);
    await this.waitIfGated("getById");
    return record;
  }

  async list(params: ListSalesRepositoryParams): Promise<PersistedSaleTransaction[]> {
    return this.inner.list(params);
  }

  async updateDraft(
    params: UpdateDraftSaleRepositoryParams,
  ): Promise<PersistedSaleTransaction> {
    return this.inner.updateDraft(params);
  }

  async complete(
    params: CompleteSaleRepositoryParams,
  ): Promise<PersistedSaleTransaction> {
    return this.inner.complete(params);
  }

  async cancel(params: CancelSaleRepositoryParams): Promise<PersistedSaleTransaction> {
    return this.inner.cancel(params);
  }

  async getIdempotencyRecord(
    params: IdempotencyLookupParams,
  ): Promise<PersistedIdempotencyRecord | null> {
    const record = await this.inner.getIdempotencyRecord(params);
    await this.waitIfGated("getIdempotencyRecord");
    return record;
  }
}

interface Harness {
  service: SalesService;
  repository: InMemorySalesRepository;
  catalogue: FakeCatalogueProvider;
  ruleProvider: FakeDiscountRuleProvider;
  setClock: (iso: string) => void;
}

function createHarness(): Harness {
  let now = "2026-11-24T09:00:00.000Z";
  let lineSequence = 0;

  const repository = new InMemorySalesRepository(() => now);
  const catalogue = new FakeCatalogueProvider();
  const ruleProvider = new FakeDiscountRuleProvider();

  catalogue.detailsById.set("item-paper", { item: paperItem });
  catalogue.detailsById.set("item-brochure", {
    item: brochureItem,
    variants: [glossyVariant, matteVariant],
  });
  catalogue.detailsById.set("item-foreign", {
    item: { ...paperItem, id: "item-foreign", businessId: otherBusinessId },
  });

  const service = new SalesService({
    repository,
    catalogueProvider: catalogue,
    discountRuleProvider: ruleProvider,
    clock: () => now,
    idGenerator: () => {
      lineSequence += 1;
      return `line-auto-${lineSequence}`;
    },
  });

  return {
    service,
    repository,
    catalogue,
    ruleProvider,
    setClock: (iso: string) => {
      now = iso;
    },
  };
}

async function createPaperDraft(
  service: SalesService,
  context: SalesRequestContext,
  quantityInput: string | number = "2",
  extra: { notes?: string; idempotencyKey?: string } = {},
): Promise<PersistedSaleTransaction> {
  return service.createDraft(context, {
    initialLines: [{ catalogItemId: "item-paper", quantityInput }],
    notes: extra.notes,
    idempotencyKey: extra.idempotencyKey,
  });
}

describe("Sales Application Service", () => {
  let harness: Harness;
  let service: SalesService;
  let repository: InMemorySalesRepository;
  let context: SalesRequestContext;

  beforeEach(() => {
    harness = createHarness();
    service = harness.service;
    repository = harness.repository;
    context = makeContext();
  });

  // --------------------------------------------------------------------------
  // Authorization & context validation
  // --------------------------------------------------------------------------
  describe("authorization and context validation", () => {
    it("rejects createDraft without canCreateDraft", async () => {
      const denied = makeContext({}, { canCreateDraft: false });
      await expect(service.createDraft(denied, {})).rejects.toBeInstanceOf(UnauthorizedActorError);
    });

    it("rejects addLineToDraft without canUpdateDraft", async () => {
      const draft = await createPaperDraft(service, context);
      const denied = makeContext({}, { canUpdateDraft: false });
      await expect(
        service.addLineToDraft(denied, {
          transactionId: draft.id,
          expectedVersion: 1,
          line: { catalogItemId: "item-paper", quantityInput: "1" },
        }),
      ).rejects.toBeInstanceOf(UnauthorizedActorError);
    });

    it("rejects removeLineFromDraft and updateDraftNotes without canUpdateDraft", async () => {
      const draft = await createPaperDraft(service, context);
      const denied = makeContext({}, { canUpdateDraft: false });

      await expect(
        service.removeLineFromDraft(denied, {
          transactionId: draft.id,
          expectedVersion: 1,
          lineId: draft.lines[0].id,
        }),
      ).rejects.toBeInstanceOf(UnauthorizedActorError);

      await expect(
        service.updateDraftNotes(denied, {
          transactionId: draft.id,
          expectedVersion: 1,
          notes: "nope",
        }),
      ).rejects.toBeInstanceOf(UnauthorizedActorError);
    });

    it("rejects completeSale without canCompleteSale", async () => {
      const draft = await createPaperDraft(service, context);
      const denied = makeContext({}, { canCompleteSale: false });
      await expect(
        service.completeSale(denied, { transactionId: draft.id, expectedVersion: 1 }),
      ).rejects.toBeInstanceOf(UnauthorizedActorError);
    });

    it("rejects cancelSale and reads without their permissions", async () => {
      const draft = await createPaperDraft(service, context);
      const deniedCancel = makeContext({}, { canCancelSale: false });
      await expect(
        service.cancelSale(deniedCancel, {
          transactionId: draft.id,
          expectedVersion: 1,
          cancellationReason: "reason",
        }),
      ).rejects.toBeInstanceOf(UnauthorizedActorError);

      const deniedView = makeContext({}, { canViewSales: false });
      await expect(service.getSaleById(deniedView, draft.id)).rejects.toBeInstanceOf(
        UnauthorizedActorError,
      );
      await expect(service.listSales(deniedView)).rejects.toBeInstanceOf(UnauthorizedActorError);
    });

    it("rejects a context without a valid userId or businessId", async () => {
      await expect(
        service.createDraft(makeContext({ userId: "   " }), {}),
      ).rejects.toBeInstanceOf(SalesInputValidationError);

      await expect(
        service.createDraft(makeContext({ businessId: "" }), {}),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("normalizes whitespace-padded context identifiers before partitioning and attribution", async () => {
      const padded = makeContext({
        userId: "  cashier-a  ",
        businessId: ` ${businessId} `,
      });

      const draft = await service.createDraft(padded, {
        initialLines: [{ catalogItemId: "item-paper", quantityInput: "1" }],
      });

      expect(draft.businessId).toBe(businessId);
      expect(draft.createdByUserId).toBe("cashier-a");

      // The record is reachable through the canonical, unpadded partition.
      const listed = await service.listSales(makeContext());
      expect(listed.map((tx) => tx.id)).toEqual([draft.id]);
      expect((await service.getSaleById(makeContext(), draft.id)).id).toBe(draft.id);

      // Completion attribution is normalized as well.
      const completed = await service.completeSale(
        makeContext({ userId: "  cashier-a  " }),
        { transactionId: draft.id, expectedVersion: 1 },
      );
      expect(completed.completedByUserId).toBe("cashier-a");
    });

    it("derives idempotency hashes from normalized context identifiers", async () => {
      const padded = makeContext({ userId: " cashier-a " });
      const params = {
        initialLines: [{ catalogItemId: "item-paper", quantityInput: "1" }],
        idempotencyKey: "normalized-context-key",
      };

      const first = await service.createDraft(padded, params);
      const replay = await service.createDraft(makeContext(), params);

      expect(replay.id).toBe(first.id);
      expect(replay.version).toBe(1);
    });
  });

  // --------------------------------------------------------------------------
  // Request parameter validation
  // --------------------------------------------------------------------------
  describe("request parameter validation", () => {
    it("rejects a missing or null request object with typed validation errors at every entry point", async () => {
      const draft = await createPaperDraft(service, context);

      const attempts = [
        service.createDraft(context, null as unknown as never),
        service.listSales(context, null as unknown as never),
        service.addLineToDraft(context, null as unknown as never),
        service.removeLineFromDraft(context, null as unknown as never),
        service.updateDraftNotes(context, null as unknown as never),
        service.completeSale(context, null as unknown as never),
        service.cancelSale(context, null as unknown as never),
      ];

      for (const attempt of attempts) {
        await expect(attempt).rejects.toBeInstanceOf(SalesInputValidationError);
      }

      // The draft remains untouched by the rejected calls.
      expect((await service.getSaleById(context, draft.id)).version).toBe(1);
    });
  });

  // --------------------------------------------------------------------------
  // Draft creation
  // --------------------------------------------------------------------------
  describe("createDraft", () => {
    it("creates a draft with authoritative line financials and a repository sale number", async () => {
      const draft = await createPaperDraft(service, context, "2");

      expect(draft.status).toBe("draft");
      expect(draft.version).toBe(1);
      expect(draft.saleNumber).toBe("SO-000001");
      expect(draft.businessId).toBe(businessId);
      expect(draft.createdByUserId).toBe("cashier-a");
      expect(draft.lines).toHaveLength(1);
      expect(draft.lines[0].subtotalKobo).toBe(1_000_000);
      expect(draft.subtotalKobo).toBe(1_000_000);
      expect(draft.discountTotalKobo).toBe(0);
      expect(draft.totalKobo).toBe(1_000_000);
      expect(draft.notes).toBeUndefined();
    });

    it("accepts a numeric quantityInput and normalizes it before domain parsing", async () => {
      const draft = await createPaperDraft(service, context, 3);
      expect(draft.lines[0].itemSnapshot.quantityUnits).toBe(3 * QUANTITY_SCALE);
      expect(draft.subtotalKobo).toBe(1_500_000);
    });

    it("rejects non-finite numeric quantity input", async () => {
      await expect(
        service.createDraft(context, {
          initialLines: [
            { catalogItemId: "item-paper", quantityInput: Number.POSITIVE_INFINITY },
          ],
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("rejects a disabled or archived catalogue item using CatalogItem.status", async () => {
      harness.catalogue.detailsById.set("item-paper", {
        item: { ...paperItem, status: "disabled" },
      });
      await expect(createPaperDraft(service, context)).rejects.toThrow(
        /cannot be sold while its status is 'disabled'/,
      );

      harness.catalogue.detailsById.set("item-paper", {
        item: { ...paperItem, status: "archived" },
      });
      await expect(createPaperDraft(service, context)).rejects.toThrow(
        /cannot be sold while its status is 'archived'/,
      );
    });

    it("rejects a disabled variant using CatalogVariant.status", async () => {
      await expect(
        service.createDraft(context, {
          initialLines: [
            {
              catalogItemId: "item-brochure",
              variantId: "var-matte",
              quantityInput: "1",
            },
          ],
        }),
      ).rejects.toThrow(/cannot be sold while its status is 'disabled'/);
    });

    it("rejects a variant that belongs to another business partition", async () => {
      harness.catalogue.detailsById.set("item-brochure", {
        item: brochureItem,
        variants: [{ ...glossyVariant, businessId: otherBusinessId }],
      });

      await expect(
        service.createDraft(context, {
          initialLines: [
            { catalogItemId: "item-brochure", variantId: "var-glossy", quantityInput: "1" },
          ],
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("rejects a variant that belongs to a different catalogue item", async () => {
      harness.catalogue.detailsById.set("item-brochure", {
        item: brochureItem,
        variants: [{ ...glossyVariant, catalogItemId: "item-paper" }],
      });

      await expect(
        service.createDraft(context, {
          initialLines: [
            { catalogItemId: "item-brochure", variantId: "var-glossy", quantityInput: "1" },
          ],
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("requires an explicit variant for variant-priced items and rejects unknown variants", async () => {
      await expect(
        service.createDraft(context, {
          initialLines: [{ catalogItemId: "item-brochure", quantityInput: "1" }],
        }),
      ).rejects.toThrow(/Variant is required/);

      await expect(
        service.createDraft(context, {
          initialLines: [
            { catalogItemId: "item-brochure", variantId: "var-unknown", quantityInput: "1" },
          ],
        }),
      ).rejects.toThrow(/is invalid for item/);
    });

    it("prices variant line items from the authoritative variant record", async () => {
      const draft = await service.createDraft(context, {
        initialLines: [
          { catalogItemId: "item-brochure", variantId: "var-glossy", quantityInput: "4" },
        ],
      });

      expect(draft.lines[0].itemSnapshot.variantId).toBe("var-glossy");
      expect(draft.lines[0].itemSnapshot.unitPriceKobo).toBe(100_000);
      expect(draft.lines[0].subtotalKobo).toBe(400_000);
    });

    it("applies a variant-scoped rule discount to a variant line item", async () => {
      harness.ruleProvider.rules = [glossyRule];

      const draft = await service.createDraft(context, {
        initialLines: [
          {
            catalogItemId: "item-brochure",
            variantId: "var-glossy",
            quantityInput: "4",
            discountSelection: { type: "rule", ruleId: "rule-glossy-2k" },
          },
        ],
      });

      const discount = draft.lines[0].discountApplied;
      if (discount?.source !== "rule") {
        throw new Error("Expected a configured rule discount snapshot.");
      }

      expect(harness.ruleProvider.calls).toBe(1);
      expect(discount.ruleId).toBe("rule-glossy-2k");
      expect(draft.lines[0].discountKobo).toBe(20_000);
      expect(draft.totalKobo).toBe(380_000);
    });

    it("treats an item from another business partition as not found", async () => {
      await expect(
        service.createDraft(context, {
          initialLines: [{ catalogItemId: "item-foreign", quantityInput: "1" }],
        }),
      ).rejects.toThrow(/was not found for business/);

      // Catalogue provider is always queried with the caller's partition.
      expect(harness.catalogue.calls.at(-1)?.businessId).toBe(businessId);
    });

    it("rejects a provider item whose ID differs from the requested catalogue item", async () => {
      // Same business, different catalogue item: the reader must not be able to sell the
      // provider's record under the requested item's identity.
      harness.catalogue.detailsById.set("item-paper", {
        item: { ...paperItem, id: "item-brochure-adjacent" },
      });

      await expect(createPaperDraft(service, context)).rejects.toBeInstanceOf(
        SalesInputValidationError,
      );
      await expect(repository.list({ businessId })).resolves.toHaveLength(0);
    });

    it("rejects a supplied variant ID on a non-variant item", async () => {
      await expect(
        service.createDraft(context, {
          initialLines: [
            { catalogItemId: "item-paper", variantId: "var-glossy", quantityInput: "1" },
          ],
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("rejects an unknown catalogue item", async () => {
      await expect(
        service.createDraft(context, {
          initialLines: [{ catalogItemId: "item-missing", quantityInput: "1" }],
        }),
      ).rejects.toThrow(/was not found for business/);
    });

    it("applies a configured rule discount and fetches active rules exactly once for many lines", async () => {
      harness.ruleProvider.rules = [paperRule];

      const intents: SaleLineIntent[] = [
        {
          catalogItemId: "item-paper",
          quantityInput: "2",
          discountSelection: { type: "rule", ruleId: "rule-paper-10" },
        },
        {
          catalogItemId: "item-paper",
          quantityInput: "4",
          discountSelection: { type: "rule", ruleId: "rule-paper-10" },
        },
        {
          catalogItemId: "item-paper",
          quantityInput: "1",
          discountSelection: { type: "rule", ruleId: "rule-paper-10" },
        },
      ];

      const draft = await service.createDraft(context, { initialLines: intents });

      expect(harness.ruleProvider.calls).toBe(1);
      expect(draft.lines).toHaveLength(3);
      expect(draft.lines[0].discountKobo).toBe(100_000);
      expect(draft.lines[1].discountKobo).toBe(200_000);
      expect(draft.lines[2].discountKobo).toBe(50_000);
      expect(draft.subtotalKobo).toBe(1_000_000 + 2_000_000 + 500_000);
      expect(draft.discountTotalKobo).toBe(350_000);
      expect(draft.totalKobo).toBe(3_150_000);
    });

    it("does not query the discount rule provider when no rule selection is present", async () => {
      await createPaperDraft(service, context);
      expect(harness.ruleProvider.calls).toBe(0);
    });

    it("applies a manual discount authorized by the actor's discount permissions", async () => {
      const draft = await service.createDraft(context, {
        initialLines: [
          {
            catalogItemId: "item-paper",
            quantityInput: "2",
            discountSelection: {
              type: "manual",
              discount: { type: "percentage", basisPoints: 500 },
              reason: "Loyalty adjustment",
            },
          },
        ],
      });

      expect(draft.lines[0].discountApplied?.source).toBe("manual");
      expect(draft.lines[0].discountApplied?.appliedByUserId).toBe("cashier-a");
      expect(draft.lines[0].discountKobo).toBe(50_000);
      expect(draft.totalKobo).toBe(950_000);
      expect(harness.ruleProvider.calls).toBe(0);
    });

    it("rejects a manual discount above the actor's authorized limit", async () => {
      const limited = makeContext({
        discountPermissions: { ...fullDiscountPermissions, maxManualDiscountBasisPoints: 100 },
      });

      await expect(
        service.createDraft(limited, {
          initialLines: [
            {
              catalogItemId: "item-paper",
              quantityInput: "1",
              discountSelection: {
                type: "manual",
                discount: { type: "percentage", basisPoints: 500 },
                reason: "Too generous",
              },
            },
          ],
        }),
      ).rejects.toThrow(/exceeds the maximum authorised limit/);
    });

    it("rejects a missing discountPermissions value with a typed validation error", async () => {
      const malformed = makeContext({
        discountPermissions: undefined as unknown as DiscountPermissions,
      });

      await expect(
        service.createDraft(malformed, {
          initialLines: [
            {
              catalogItemId: "item-paper",
              quantityInput: "1",
              discountSelection: {
                type: "manual",
                discount: { type: "percentage", basisPoints: 100 },
                reason: "Malformed permissions",
              },
            },
          ],
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("rejects malformed discount permission flags and limits with a typed validation error", async () => {
      const missingFlag = makeContext({
        discountPermissions: {
          ...fullDiscountPermissions,
          canApplyManualDiscounts: undefined,
        } as unknown as DiscountPermissions,
      });
      const badLimit = makeContext({
        discountPermissions: {
          ...fullDiscountPermissions,
          maxManualDiscountKobo: "500" as unknown as number,
        } as unknown as DiscountPermissions,
      });

      const manualLine: SaleLineIntent = {
        catalogItemId: "item-paper",
        quantityInput: "1",
        discountSelection: {
          type: "manual",
          discount: { type: "percentage", basisPoints: 100 },
          reason: "Malformed permissions",
        },
      };

      await expect(
        service.createDraft(missingFlag, { initialLines: [manualLine] }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
      await expect(
        service.createDraft(badLimit, { initialLines: [manualLine] }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("rejects missing, empty, unknown and unavailable configured rule IDs with typed errors", async () => {
      harness.ruleProvider.rules = [paperRule];

      const withRuleId = (ruleId: unknown): SaleLineIntent => ({
        catalogItemId: "item-paper",
        quantityInput: "1",
        discountSelection: { type: "rule", ruleId } as { type: "rule"; ruleId: string },
      });

      await expect(
        service.createDraft(context, { initialLines: [withRuleId("")] }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
      await expect(
        service.createDraft(context, { initialLines: [withRuleId(undefined)] }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);

      const unknownRule = service.createDraft(context, {
        initialLines: [withRuleId("rule-missing")],
      });
      await expect(unknownRule).rejects.toBeInstanceOf(SalesInputValidationError);
      await expect(unknownRule).rejects.toThrow(/unknown or no longer active/);

      // Empty trusted-rule collection must also produce a typed error, never a substitute rule.
      harness.ruleProvider.rules = [];
      await expect(
        service.createDraft(context, { initialLines: [withRuleId("rule-paper-10")] }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("rejects a configured rule that does not apply to the selected catalogue item", async () => {
      harness.ruleProvider.rules = [glossyRule];

      await expect(
        service.createDraft(context, {
          initialLines: [
            {
              catalogItemId: "item-paper",
              quantityInput: "1",
              discountSelection: { type: "rule", ruleId: "rule-glossy-2k" },
            },
          ],
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("rejects malformed manual discounts with typed validation errors", async () => {
      const malformed: Array<{ discount?: unknown; reason?: unknown }> = [
        { discount: undefined, reason: "Missing discount" },
        { discount: { type: "bogus" }, reason: "Unknown type" },
        { discount: { type: "percentage", basisPoints: 12.5 }, reason: "Fractional" },
        { discount: { type: "percentage", basisPoints: 10_001 }, reason: "Out of bounds" },
        { discount: { type: "fixed", amountKobo: -1 }, reason: "Negative" },
        { discount: { type: "percentage", basisPoints: 100 }, reason: "   " },
      ];

      for (const selection of malformed) {
        const intent = {
          catalogItemId: "item-paper",
          quantityInput: "1",
          discountSelection: { type: "manual", ...selection },
        } as unknown as SaleLineIntent;

        await expect(
          service.createDraft(context, { initialLines: [intent] }),
        ).rejects.toBeInstanceOf(SalesInputValidationError);
      }
    });

    it("rejects unknown discount selection types instead of silently ignoring them", async () => {
      const intent = {
        catalogItemId: "item-paper",
        quantityInput: "1",
        discountSelection: { type: "bogus" },
      } as unknown as SaleLineIntent;

      await expect(
        service.createDraft(context, { initialLines: [intent] }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("rejects denied configured and manual discount permissions with typed authorization errors", async () => {
      harness.ruleProvider.rules = [paperRule];
      const noConfigured = makeContext({
        discountPermissions: { ...fullDiscountPermissions, canApplyConfiguredDiscounts: false },
      });
      const noManual = makeContext({
        discountPermissions: { ...fullDiscountPermissions, canApplyManualDiscounts: false },
      });

      await expect(
        service.createDraft(noConfigured, {
          initialLines: [
            {
              catalogItemId: "item-paper",
              quantityInput: "1",
              discountSelection: { type: "rule", ruleId: "rule-paper-10" },
            },
          ],
        }),
      ).rejects.toBeInstanceOf(UnauthorizedActorError);

      await expect(
        service.createDraft(noManual, {
          initialLines: [
            {
              catalogItemId: "item-paper",
              quantityInput: "1",
              discountSelection: {
                type: "manual",
                discount: { type: "percentage", basisPoints: 100 },
                reason: "Loyalty adjustment",
              },
            },
          ],
        }),
      ).rejects.toBeInstanceOf(UnauthorizedActorError);
    });

    it("rejects non-string notes on draft creation", async () => {
      await expect(
        service.createDraft(context, { notes: 42 as unknown as string }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("uses a deterministic transaction id derived from the idempotency key", async () => {
      const first = await createPaperDraft(service, context, "1", {
        idempotencyKey: "draft-key-1",
      });
      const replay = await createPaperDraft(service, context, "1", {
        idempotencyKey: "draft-key-1",
      });

      expect(replay.id).toBe(first.id);
      expect(replay.version).toBe(1);
    });

    it("replays an idempotent createDraft without re-querying catalogue or rules", async () => {
      harness.ruleProvider.rules = [paperRule];
      const intent: SaleLineIntent = {
        catalogItemId: "item-paper",
        quantityInput: "2",
        discountSelection: { type: "rule", ruleId: "rule-paper-10" },
      };

      const first = await service.createDraft(context, {
        initialLines: [intent],
        idempotencyKey: "replay-key",
      });

      const catalogueCalls = harness.catalogue.calls.length;
      const ruleCalls = harness.ruleProvider.calls;

      const second = await service.createDraft(context, {
        initialLines: [intent],
        idempotencyKey: "replay-key",
      });

      expect(second).toEqual(first);
      expect(harness.catalogue.calls).toHaveLength(catalogueCalls);
      expect(harness.ruleProvider.calls).toBe(ruleCalls);
    });

    it("rejects reuse of an idempotency key with a different payload or actor", async () => {
      await createPaperDraft(service, context, "1", { idempotencyKey: "shared-key" });

      await expect(
        createPaperDraft(service, context, "2", { idempotencyKey: "shared-key" }),
      ).rejects.toBeInstanceOf(IdempotencyPayloadMismatchError);

      await expect(
        createPaperDraft(service, makeContext({ userId: "cashier-b" }), "1", {
          idempotencyKey: "shared-key",
        }),
      ).rejects.toBeInstanceOf(IdempotencyPayloadMismatchError);
    });
  });

  // --------------------------------------------------------------------------
  // Read paths & tenant isolation
  // --------------------------------------------------------------------------
  describe("getSaleById and listSales", () => {
    it("returns a transaction within the caller's partition", async () => {
      const draft = await createPaperDraft(service, context);
      const fetched = await service.getSaleById(context, draft.id);
      expect(fetched.id).toBe(draft.id);
    });

    it("hides another tenant's transaction behind TransactionNotFoundError", async () => {
      const draft = await createPaperDraft(service, context);
      const foreignContext = makeContext({ businessId: otherBusinessId });

      await expect(service.getSaleById(foreignContext, draft.id)).rejects.toBeInstanceOf(
        TransactionNotFoundError,
      );
      expect(await service.listSales(foreignContext)).toEqual([]);
    });

    it("cannot be redirected to another tenant by a runtime businessId property", async () => {
      const alphaDraft = await createPaperDraft(service, context);

      const foreignContext = makeContext({ businessId: otherBusinessId });
      const foreignDraft = await service.createDraft(foreignContext, {
        initialLines: [{ catalogItemId: "item-foreign", quantityInput: "1" }],
      });
      expect(foreignDraft.businessId).toBe(otherBusinessId);

      // Simulates an untyped caller (or JSON body) smuggling a businessId past the
      // ListSalesParams type boundary.
      const hostileParams = { businessId: otherBusinessId } as unknown as ListSalesParams;
      const listed = await service.listSales(context, hostileParams);

      expect(listed.map((tx) => tx.id)).toEqual([alphaDraft.id]);
      expect(listed.some((tx) => tx.id === foreignDraft.id)).toBe(false);
      expect(await service.listSales(foreignContext)).toHaveLength(1);
    });

    it("forwards status filtering to the repository", async () => {
      const draft = await createPaperDraft(service, context);
      await createPaperDraft(service, context);

      await service.completeSale(context, { transactionId: draft.id, expectedVersion: 1 });

      const completed = await service.listSales(context, { status: "completed" });
      const drafts = await service.listSales(context, { status: "draft" });

      expect(completed).toHaveLength(1);
      expect(completed[0].id).toBe(draft.id);
      expect(drafts).toHaveLength(1);
    });

    it("rejects an empty transaction id", async () => {
      await expect(service.getSaleById(context, "  ")).rejects.toBeInstanceOf(
        SalesInputValidationError,
      );
    });
  });

  // --------------------------------------------------------------------------
  // Draft mutations
  // --------------------------------------------------------------------------
  describe("addLineToDraft", () => {
    it("appends a domain line and increments the version with recomputed totals", async () => {
      const draft = await createPaperDraft(service, context, "2");

      const updated = await service.addLineToDraft(context, {
        transactionId: draft.id,
        expectedVersion: 1,
        line: { catalogItemId: "item-paper", quantityInput: "3" },
      });

      expect(updated.version).toBe(2);
      expect(updated.lines).toHaveLength(2);
      expect(updated.subtotalKobo).toBe(2_500_000);
      expect(updated.totalKobo).toBe(2_500_000);
      expect(updated.saleNumber).toBe(draft.saleNumber);
    });

    it("fetches discount rules once for a single rule-discounted added line", async () => {
      harness.ruleProvider.rules = [paperRule];
      const draft = await createPaperDraft(service, context, "1");

      await service.addLineToDraft(context, {
        transactionId: draft.id,
        expectedVersion: 1,
        line: {
          catalogItemId: "item-paper",
          quantityInput: "2",
          discountSelection: { type: "rule", ruleId: "rule-paper-10" },
        },
      });

      expect(harness.ruleProvider.calls).toBe(1);
    });

    it("rejects a stale expectedVersion", async () => {
      const draft = await createPaperDraft(service, context);
      await expect(
        service.addLineToDraft(context, {
          transactionId: draft.id,
          expectedVersion: 5,
          line: { catalogItemId: "item-paper", quantityInput: "1" },
        }),
      ).rejects.toBeInstanceOf(StaleVersionError);
    });

    it("rejects adding lines to a completed transaction", async () => {
      const draft = await createPaperDraft(service, context);
      const completed = await service.completeSale(context, {
        transactionId: draft.id,
        expectedVersion: 1,
      });

      await expect(
        service.addLineToDraft(context, {
          transactionId: completed.id,
          expectedVersion: completed.version,
          line: { catalogItemId: "item-paper", quantityInput: "1" },
        }),
      ).rejects.toBeInstanceOf(InvalidTransactionStateError);
    });

    it("rejects an unknown transaction", async () => {
      await expect(
        service.addLineToDraft(context, {
          transactionId: "tx-missing",
          expectedVersion: 1,
          line: { catalogItemId: "item-paper", quantityInput: "1" },
        }),
      ).rejects.toBeInstanceOf(TransactionNotFoundError);
    });
  });

  describe("removeLineFromDraft", () => {
    it("removes a line and recomputes totals through the domain", async () => {
      const draft = await service.createDraft(context, {
        initialLines: [
          { catalogItemId: "item-paper", quantityInput: "2" },
          { catalogItemId: "item-paper", quantityInput: "4" },
        ],
      });

      const updated = await service.removeLineFromDraft(context, {
        transactionId: draft.id,
        expectedVersion: 1,
        lineId: draft.lines[0].id,
      });

      expect(updated.version).toBe(2);
      expect(updated.lines).toHaveLength(1);
      expect(updated.subtotalKobo).toBe(2_000_000);
      expect(updated.totalKobo).toBe(2_000_000);
    });

    it("allows removing the final line, leaving an empty draft", async () => {
      const draft = await createPaperDraft(service, context);
      const updated = await service.removeLineFromDraft(context, {
        transactionId: draft.id,
        expectedVersion: 1,
        lineId: draft.lines[0].id,
      });

      expect(updated.lines).toHaveLength(0);
      expect(updated.subtotalKobo).toBe(0);
      expect(updated.totalKobo).toBe(0);
    });

    it("rejects an unknown line id and an empty line id", async () => {
      const draft = await createPaperDraft(service, context);

      await expect(
        service.removeLineFromDraft(context, {
          transactionId: draft.id,
          expectedVersion: 1,
          lineId: "line-nope",
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);

      await expect(
        service.removeLineFromDraft(context, {
          transactionId: draft.id,
          expectedVersion: 1,
          lineId: "",
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });
  });

  describe("updateDraftNotes", () => {
    it("replaces notes and bumps the version without touching financials", async () => {
      const draft = await createPaperDraft(service, context, "2", { notes: "original" });

      const updated = await service.updateDraftNotes(context, {
        transactionId: draft.id,
        expectedVersion: 1,
        notes: "updated",
      });

      expect(updated.version).toBe(2);
      expect(updated.notes).toBe("updated");
      expect(updated.subtotalKobo).toBe(draft.subtotalKobo);
      expect(updated.totalKobo).toBe(draft.totalKobo);
      expect(updated.lines).toEqual(draft.lines);
    });

    it("clears notes when omitted", async () => {
      const draft = await createPaperDraft(service, context, "1", { notes: "remove me" });
      const updated = await service.updateDraftNotes(context, {
        transactionId: draft.id,
        expectedVersion: 1,
      });
      expect(updated.notes).toBeUndefined();
    });

    it("rejects non-string notes with a typed validation error", async () => {
      const draft = await createPaperDraft(service, context);
      await expect(
        service.updateDraftNotes(context, {
          transactionId: draft.id,
          expectedVersion: 1,
          notes: 7 as unknown as string,
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("rejects a stale version", async () => {
      const draft = await createPaperDraft(service, context);
      await expect(
        service.updateDraftNotes(context, {
          transactionId: draft.id,
          expectedVersion: 2,
          notes: "stale",
        }),
      ).rejects.toBeInstanceOf(StaleVersionError);
    });
  });

  // --------------------------------------------------------------------------
  // Completion
  // --------------------------------------------------------------------------
  describe("completeSale", () => {
    it("completes a draft with a server-generated timestamp and actor attribution", async () => {
      const draft = await createPaperDraft(service, context);
      harness.setClock("2026-11-24T09:30:00.000Z");

      const completed = await service.completeSale(context, {
        transactionId: draft.id,
        expectedVersion: 1,
      });

      expect(completed.status).toBe("completed");
      expect(completed.version).toBe(2);
      expect(completed.completedAt).toBe("2026-11-24T09:30:00.000Z");
      expect(completed.completedByUserId).toBe("cashier-a");
      expect(completed.createdByUserId).toBe("cashier-a");
      expect(completed.totalKobo).toBe(draft.totalKobo);
    });

    it("allows a different cashier to complete another cashier's sale", async () => {
      const draft = await createPaperDraft(service, makeContext({ userId: "cashier-a" }));

      const completed = await service.completeSale(
        makeContext({ userId: "cashier-b" }),
        { transactionId: draft.id, expectedVersion: 1 },
      );

      expect(completed.status).toBe("completed");
      expect(completed.createdByUserId).toBe("cashier-a");
      expect(completed.completedByUserId).toBe("cashier-b");
    });

    it("rejects completion of an empty draft with a typed domain error", async () => {
      const draft = await service.createDraft(context, {});

      const attempt = service.completeSale(context, {
        transactionId: draft.id,
        expectedVersion: 1,
      });

      await expect(attempt).rejects.toBeInstanceOf(EmptyDraftCompletionError);
      await expect(attempt).rejects.toThrow(/requires at least one sale line/);
    });

    it("rejects completion of an already completed or cancelled transaction", async () => {
      const draft = await createPaperDraft(service, context);
      const completed = await service.completeSale(context, {
        transactionId: draft.id,
        expectedVersion: 1,
      });

      await expect(
        service.completeSale(context, {
          transactionId: completed.id,
          expectedVersion: completed.version,
        }),
      ).rejects.toBeInstanceOf(InvalidTransactionStateError);

      const cancelled = await service.cancelSale(context, {
        transactionId: completed.id,
        expectedVersion: completed.version,
        cancellationReason: "Customer returned goods",
      });

      await expect(
        service.completeSale(context, {
          transactionId: cancelled.id,
          expectedVersion: cancelled.version,
        }),
      ).rejects.toBeInstanceOf(InvalidTransactionStateError);
    });

    it("rejects a stale expectedVersion", async () => {
      const draft = await createPaperDraft(service, context);
      await expect(
        service.completeSale(context, { transactionId: draft.id, expectedVersion: 3 }),
      ).rejects.toBeInstanceOf(StaleVersionError);
    });

    it("replays an identical idempotent completion without a version bump", async () => {
      const draft = await createPaperDraft(service, context);
      const first = await service.completeSale(context, {
        transactionId: draft.id,
        expectedVersion: 1,
        idempotencyKey: "complete-key",
      });

      const replay = await service.completeSale(context, {
        transactionId: draft.id,
        expectedVersion: 1,
        idempotencyKey: "complete-key",
      });

      expect(replay).toEqual(first);
      expect(replay.version).toBe(2);
    });

    it("rejects replay by a different actor (actor binding)", async () => {
      const draft = await createPaperDraft(service, context);
      await service.completeSale(context, {
        transactionId: draft.id,
        expectedVersion: 1,
        idempotencyKey: "bind-key",
      });

      await expect(
        service.completeSale(makeContext({ userId: "cashier-b" }), {
          transactionId: draft.id,
          expectedVersion: 1,
          idempotencyKey: "bind-key",
        }),
      ).rejects.toBeInstanceOf(IdempotencyPayloadMismatchError);
    });

    it("rejects a replay whose expectedVersion no longer matches the original precondition", async () => {
      const draft = await createPaperDraft(service, context);
      await service.completeSale(context, {
        transactionId: draft.id,
        expectedVersion: 1,
        idempotencyKey: "version-key",
      });

      await expect(
        service.completeSale(context, {
          transactionId: draft.id,
          expectedVersion: 2,
          idempotencyKey: "version-key",
        }),
      ).rejects.toBeInstanceOf(StaleVersionError);
    });
  });

  // --------------------------------------------------------------------------
  // Cancellation
  // --------------------------------------------------------------------------
  describe("cancelSale", () => {
    async function completeDraft(): Promise<PersistedSaleTransaction> {
      const draft = await createPaperDraft(service, context);
      return service.completeSale(context, { transactionId: draft.id, expectedVersion: 1 });
    }

    it("cancels a completed sale with a server-generated timestamp", async () => {
      const completed = await completeDraft();
      harness.setClock("2026-11-24T10:00:00.000Z");

      const cancelled = await service.cancelSale(context, {
        transactionId: completed.id,
        expectedVersion: 2,
        cancellationReason: "Refund issued",
      });

      expect(cancelled.status).toBe("cancelled");
      expect(cancelled.version).toBe(3);
      expect(cancelled.cancelledAt).toBe("2026-11-24T10:00:00.000Z");
      expect(cancelled.cancelledByUserId).toBe("cashier-a");
      expect(cancelled.cancellationReason).toBe("Refund issued");
      expect(cancelled.totalKobo).toBe(completed.totalKobo);
    });

    it("allows a different cashier to cancel another cashier's completed sale while preserving completion attribution", async () => {
      const completed = await completeDraft();

      const cancelled = await service.cancelSale(makeContext({ userId: "cashier-c" }), {
        transactionId: completed.id,
        expectedVersion: 2,
        cancellationReason: "Supervisor void",
      });

      expect(cancelled.completedByUserId).toBe("cashier-a");
      expect(cancelled.cancelledByUserId).toBe("cashier-c");
    });

    it("requires a non-empty cancellation reason", async () => {
      const completed = await completeDraft();
      await expect(
        service.cancelSale(context, {
          transactionId: completed.id,
          expectedVersion: 2,
          cancellationReason: "   ",
        }),
      ).rejects.toBeInstanceOf(SalesInputValidationError);
    });

    it("rejects cancelling a draft or an already cancelled sale", async () => {
      const draft = await createPaperDraft(service, context);
      await expect(
        service.cancelSale(context, {
          transactionId: draft.id,
          expectedVersion: 1,
          cancellationReason: "Too early",
        }),
      ).rejects.toBeInstanceOf(InvalidTransactionStateError);

      const completed = await completeDraft();
      const cancelled = await service.cancelSale(context, {
        transactionId: completed.id,
        expectedVersion: 2,
        cancellationReason: "First cancellation",
      });

      await expect(
        service.cancelSale(context, {
          transactionId: cancelled.id,
          expectedVersion: cancelled.version,
          cancellationReason: "Second cancellation",
        }),
      ).rejects.toBeInstanceOf(InvalidTransactionStateError);
    });

    it("replays an identical idempotent cancellation without a version bump", async () => {
      const completed = await completeDraft();

      const first = await service.cancelSale(context, {
        transactionId: completed.id,
        expectedVersion: 2,
        cancellationReason: "Refund",
        idempotencyKey: "cancel-key",
      });

      const replay = await service.cancelSale(context, {
        transactionId: completed.id,
        expectedVersion: 2,
        cancellationReason: "Refund",
        idempotencyKey: "cancel-key",
      });

      expect(replay).toEqual(first);
      expect(replay.version).toBe(3);
    });

    it("rejects a replay with a modified reason (payload hash verification)", async () => {
      const completed = await completeDraft();
      await service.cancelSale(context, {
        transactionId: completed.id,
        expectedVersion: 2,
        cancellationReason: "Refund",
        idempotencyKey: "cancel-reason-key",
      });

      await expect(
        service.cancelSale(context, {
          transactionId: completed.id,
          expectedVersion: 2,
          cancellationReason: "Different reason",
          idempotencyKey: "cancel-reason-key",
        }),
      ).rejects.toBeInstanceOf(IdempotencyPayloadMismatchError);
    });

    it("rejects a replay by a different actor", async () => {
      const completed = await completeDraft();
      await service.cancelSale(context, {
        transactionId: completed.id,
        expectedVersion: 2,
        cancellationReason: "Refund",
        idempotencyKey: "cancel-actor-key",
      });

      await expect(
        service.cancelSale(makeContext({ userId: "cashier-d" }), {
          transactionId: completed.id,
          expectedVersion: 2,
          cancellationReason: "Refund",
          idempotencyKey: "cancel-actor-key",
        }),
      ).rejects.toBeInstanceOf(IdempotencyPayloadMismatchError);
    });
  });

  // --------------------------------------------------------------------------
  // Genuine concurrency (deterministic interleaving, not sequential Promise.all)
  // --------------------------------------------------------------------------
  describe("concurrency under genuine interleaving", () => {
    it("competing completions that both read version 1 yield exactly one success and one StaleVersionError", async () => {
      const draft = await createPaperDraft(service, context);
      const gate = new InterleavingGate(2);
      const interleaved = new InterleavedSalesRepository(repository, gate, "getById");
      const racingService = new SalesService({
        repository: interleaved,
        catalogueProvider: harness.catalogue,
        discountRuleProvider: harness.ruleProvider,
        clock: () => "2026-11-24T09:45:00.000Z",
      });

      const results = await Promise.allSettled([
        racingService.completeSale(context, {
          transactionId: draft.id,
          expectedVersion: 1,
        }),
        racingService.completeSale(makeContext({ userId: "cashier-b" }), {
          transactionId: draft.id,
          expectedVersion: 1,
        }),
      ]);

      const fulfilled = results.filter(
        (result): result is PromiseFulfilledResult<PersistedSaleTransaction> =>
          result.status === "fulfilled",
      );
      const rejected = results.filter(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(StaleVersionError);

      // Exactly one completion was persisted: a single version bump and one completion timestamp.
      const stored = await repository.getById(businessId, draft.id);
      expect(stored?.status).toBe("completed");
      expect(stored?.version).toBe(2);
      expect(stored?.completedAt).toBe("2026-11-24T09:45:00.000Z");
      expect(stored?.completedByUserId).toBe(fulfilled[0].value.completedByUserId);
    });

    it("competing addLineToDraft calls that both read version 1 add exactly one line", async () => {
      const draft = await createPaperDraft(service, context, "1");
      const gate = new InterleavingGate(2);
      const interleaved = new InterleavedSalesRepository(repository, gate, "getById");
      const racingService = new SalesService({
        repository: interleaved,
        catalogueProvider: harness.catalogue,
        discountRuleProvider: harness.ruleProvider,
        clock: () => "2026-11-24T09:50:00.000Z",
        idGenerator: (() => {
          let sequence = 0;
          return () => {
            sequence += 1;
            return `race-line-${sequence}`;
          };
        })(),
      });

      const results = await Promise.allSettled([
        racingService.addLineToDraft(context, {
          transactionId: draft.id,
          expectedVersion: 1,
          line: { catalogItemId: "item-paper", quantityInput: "2" },
        }),
        racingService.addLineToDraft(context, {
          transactionId: draft.id,
          expectedVersion: 1,
          line: { catalogItemId: "item-paper", quantityInput: "3" },
        }),
      ]);

      const fulfilled = results.filter((result) => result.status === "fulfilled");
      const rejected = results.filter(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(StaleVersionError);

      const stored = await repository.getById(businessId, draft.id);
      expect(stored?.version).toBe(2);
      expect(stored?.lines).toHaveLength(2);
    });

    it("concurrent same-key createDraft requests that both miss the pre-flight lookup create one transaction", async () => {
      const gate = new InterleavingGate(2);
      const interleaved = new InterleavedSalesRepository(
        repository,
        gate,
        "getIdempotencyRecord",
      );
      const racingService = new SalesService({
        repository: interleaved,
        catalogueProvider: harness.catalogue,
        discountRuleProvider: harness.ruleProvider,
        clock: () => "2026-11-24T09:55:00.000Z",
      });

      const params = {
        initialLines: [{ catalogItemId: "item-paper", quantityInput: "2" }],
        idempotencyKey: "concurrent-draft-key",
      };

      const [first, second] = await Promise.all([
        racingService.createDraft(context, params),
        racingService.createDraft(context, params),
      ]);

      expect(first.id).toBe(second.id);
      expect(first.saleNumber).toBe(second.saleNumber);
      expect(first.version).toBe(1);

      const persisted = await racingService.listSales(context);
      expect(persisted).toHaveLength(1);
      expect(persisted[0].id).toBe(first.id);

      // Only one sale number was consumed by the racing pair.
      const next = await racingService.createDraft(context, {
        initialLines: [{ catalogItemId: "item-paper", quantityInput: "1" }],
      });
      expect(next.saleNumber).toBe("SO-000002");
    });

    it("concurrent same-key completions both reading version 1 complete once and both observe the same result", async () => {
      const draft = await createPaperDraft(service, context);
      const gate = new InterleavingGate(2);
      const interleaved = new InterleavedSalesRepository(repository, gate, "getById");
      const racingService = new SalesService({
        repository: interleaved,
        catalogueProvider: harness.catalogue,
        discountRuleProvider: harness.ruleProvider,
        clock: () => "2026-11-24T10:05:00.000Z",
      });

      const params = {
        transactionId: draft.id,
        expectedVersion: 1,
        idempotencyKey: "concurrent-complete-key",
      };

      const [first, second] = await Promise.all([
        racingService.completeSale(context, params),
        racingService.completeSale(context, params),
      ]);

      expect(first.version).toBe(2);
      expect(second.version).toBe(2);
      expect(second.completedAt).toBe(first.completedAt);
      expect(second.completedByUserId).toBe(first.completedByUserId);

      const stored = await repository.getById(businessId, draft.id);
      expect(stored?.version).toBe(2);
      expect(stored?.status).toBe("completed");

      // A later replay of the same key still resolves to the single stored completion.
      const replay = await racingService.completeSale(context, params);
      expect(replay.version).toBe(2);
    });

    it("concurrent same-key cancellations complete once and a subsequent replay returns the stored cancellation", async () => {
      const draft = await createPaperDraft(service, context);
      const completed = await service.completeSale(context, {
        transactionId: draft.id,
        expectedVersion: 1,
      });

      const gate = new InterleavingGate(2);
      const interleaved = new InterleavedSalesRepository(repository, gate, "getById");
      const racingService = new SalesService({
        repository: interleaved,
        catalogueProvider: harness.catalogue,
        discountRuleProvider: harness.ruleProvider,
        clock: () => "2026-11-24T10:15:00.000Z",
      });

      const params = {
        transactionId: completed.id,
        expectedVersion: completed.version,
        cancellationReason: "Concurrent refund",
        idempotencyKey: "concurrent-cancel-key",
      };

      const [first, second] = await Promise.all([
        racingService.cancelSale(context, params),
        racingService.cancelSale(context, params),
      ]);

      expect(first.version).toBe(3);
      expect(second.version).toBe(3);
      expect(second.cancelledAt).toBe(first.cancelledAt);

      const stored = await repository.getById(businessId, completed.id);
      expect(stored?.version).toBe(3);
      expect(stored?.status).toBe("cancelled");

      const replay = await racingService.cancelSale(context, params);
      expect(replay.version).toBe(3);
    });
  });
});
