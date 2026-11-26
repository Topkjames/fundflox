/**
 * FundFlox Sales Application Service Layer
 *
 * Orchestrates sales transactions between pure domain factories, authoritative catalogue
 * and discount providers, and the sales persistence repository.
 */

import { createHash, randomUUID } from "node:crypto";
import type { CatalogItem, CatalogVariant, Category } from "../catalogue/catalog";
import {
  canItemBeSold,
  createSaleLineSnapshot,
  snapshotToSaleLineContext,
} from "../catalogue/catalog";
import type {
  DiscountRule,
  DiscountPermissions,
  SaleLineContext,
} from "../finance/discountRules";
import { isQuantityInRange, isRuleApplicableToScope } from "../finance/discountRules";
import { BASIS_POINTS_SCALE } from "../finance/sales";
import type { DiscountInput } from "../finance/sales";
import type {
  SaleTransactionStatus,
  SaleLine,
  LineDiscountSelection,
} from "./transactions";
import {
  createSaleLine,
  addLineToSale,
  removeLineFromSale,
  updateSaleNotes,
  completeSale as completeDomainSale,
  cancelSale as cancelDomainSale,
} from "./transactions";
import type {
  SalesRepository,
  PersistedSaleTransaction,
} from "./repository";
import { IDEMPOTENCY_OPERATIONS } from "./repository";
import {
  SalesInputValidationError,
  TransactionNotFoundError,
  StaleVersionError,
  IdempotencyPayloadMismatchError,
  InvalidTransactionStateError,
  UnauthorizedActorError,
  EmptyDraftCompletionError,
} from "./errors";
import { canonicalizeJson, computePayloadHash } from "./payloadHash";

/**
 * Operational permissions governing access to sales workflows.
 */
export interface SalesOperationalPermissions {
  readonly canCreateDraft: boolean;
  readonly canUpdateDraft: boolean;
  readonly canCompleteSale: boolean;
  readonly canCancelSale: boolean;
  readonly canViewSales: boolean;
}

/**
 * Authoritative, server-verified request context for sales operations.
 */
export interface SalesRequestContext {
  readonly userId: string;
  readonly businessId: string;
  readonly operationalPermissions: SalesOperationalPermissions;
  readonly discountPermissions: DiscountPermissions;
}

/**
 * Detailed catalogue item with optional category and available variants.
 */
export interface CatalogueItemDetails {
  readonly item: CatalogItem;
  readonly category?: Category;
  readonly variants?: readonly CatalogVariant[];
}

/**
 * Authoritative provider boundary for catalogue and inventory data.
 */
export interface CatalogueProvider {
  /**
   * Retrieves an active catalogue item, its category, and valid variants,
   * scoped strictly to the business partition. Returns null if missing or inactive.
   */
  getItemDetails(
    businessId: string,
    catalogItemId: string,
  ): Promise<CatalogueItemDetails | null>;
}

/**
 * Authoritative provider boundary for business discount rules.
 */
export interface DiscountRuleProvider {
  /**
   * Retrieves all active, enabled discount rules for the business partition.
   */
  getActiveRules(businessId: string): Promise<readonly DiscountRule[]>;
}

/**
 * Discount intent submitted for a sale line.
 */
export type ServiceDiscountSelection =
  | {
      readonly type: "rule";
      readonly ruleId: string;
    }
  | {
      readonly type: "manual";
      readonly discount: DiscountInput;
      readonly reason: string;
    };

/**
 * Intent for constructing or adding a sale line.
 * Raw financial numbers are never trusted from the client.
 */
export interface SaleLineIntent {
  readonly catalogItemId: string;
  readonly variantId?: string;
  readonly quantityInput: string | number;
  readonly discountSelection?: ServiceDiscountSelection;
}

/**
 * Parameters for creating a draft sale.
 */
export interface CreateDraftSaleParams {
  readonly id?: string;
  readonly initialLines?: readonly SaleLineIntent[];
  readonly notes?: string;
  readonly idempotencyKey?: string;
}

/**
 * Parameters for adding a sale line to an existing draft.
 */
export interface AddLineToDraftParams {
  readonly transactionId: string;
  readonly expectedVersion: number;
  readonly line: SaleLineIntent;
}

/**
 * Parameters for removing a sale line from an existing draft.
 */
export interface RemoveLineFromDraftParams {
  readonly transactionId: string;
  readonly expectedVersion: number;
  readonly lineId: string;
}

/**
 * Parameters for updating notes on an existing draft.
 */
export interface UpdateDraftNotesParams {
  readonly transactionId: string;
  readonly expectedVersion: number;
  readonly notes?: string;
}

/**
 * Parameters for completing an existing draft sale.
 */
export interface CompleteSaleParams {
  readonly transactionId: string;
  readonly expectedVersion: number;
  readonly idempotencyKey?: string;
}

/**
 * Parameters for cancelling a completed sale.
 */
export interface CancelSaleParams {
  readonly transactionId: string;
  readonly expectedVersion: number;
  readonly cancellationReason: string;
  readonly idempotencyKey?: string;
}

/**
 * Parameters for listing transactions within a business partition.
 */
export interface ListSalesParams {
  readonly status?: SaleTransactionStatus;
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly limit?: number;
  readonly offset?: number;
}

/**
 * Dependency bundle required to instantiate the SalesService.
 */
export interface SalesServiceDependencies {
  readonly repository: SalesRepository;
  readonly catalogueProvider: CatalogueProvider;
  readonly discountRuleProvider: DiscountRuleProvider;
  readonly clock?: () => string;
  readonly idGenerator?: () => string;
}

/**
 * Derives a deterministic UUID string from a namespace and key using SHA-256.
 */
export function deriveDeterministicId(namespace: string, key: string): string {
  const hash = createHash("sha256").update(canonicalizeJson([namespace, key])).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

/**
 * Validates that a public service entry point received a request object. Guards against
 * missing/null arguments so callers get a typed validation error instead of a TypeError
 * when the first property is read.
 */
function requireParamsObject<T extends object>(params: unknown, operation: string): T {
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    throw new SalesInputValidationError(
      "params",
      `A valid ${operation} request object is required.`,
    );
  }
  return params as T;
}

/**
 * Validates optional sale notes: absent is allowed, any provided value must be a string.
 */
function requireOptionalNotes(notes: unknown): string | undefined {
  if (notes === undefined) {
    return undefined;
  }
  if (typeof notes !== "string") {
    throw new SalesInputValidationError("notes", "Notes must be a string when provided.");
  }
  return notes;
}

/**
 * Validates expected version is a positive safe integer.
 */
function requireValidExpectedVersion(version: unknown): number {
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) {
    throw new SalesInputValidationError("expectedVersion", "Must be a positive safe integer.");
  }
  return version;
}

/**
 * Validates transactionId is a non-empty string.
 */
function requireValidTransactionId(transactionId: unknown): string {
  if (typeof transactionId !== "string" || transactionId.trim() === "") {
    throw new SalesInputValidationError("transactionId", "Must be a non-empty string.");
  }
  return transactionId.trim();
}

/**
 * Normalizes a client-supplied quantity into the canonical string form consumed by the
 * catalogue quantity parser. Numeric inputs are accepted for ergonomics, but the input must
 * be finite; precision and whole-number policy checks remain the domain's responsibility.
 */
function normalizeQuantityInput(quantityInput: unknown): string {
  if (typeof quantityInput === "string") {
    return quantityInput;
  }
  if (typeof quantityInput === "number" && Number.isFinite(quantityInput)) {
    return String(quantityInput);
  }
  throw new SalesInputValidationError(
    "quantityInput",
    "Must be a finite number or numeric string.",
  );
}

/**
 * Application service coordinating sales workflows with optimistic concurrency,
 * idempotency, RBAC authorization, and pure financial domain arithmetic.
 */
export class SalesService {
  private readonly clock: () => string;
  private readonly idGenerator: () => string;

  constructor(private readonly dependencies: SalesServiceDependencies) {
    if (!dependencies || !dependencies.repository || !dependencies.catalogueProvider || !dependencies.discountRuleProvider) {
      throw new Error("SalesService requires repository, catalogueProvider, and discountRuleProvider dependencies.");
    }
    this.clock = dependencies.clock ?? (() => new Date().toISOString());
    this.idGenerator = dependencies.idGenerator ?? (() => randomUUID());
  }

  /**
   * Asserts context integrity and operational permissions, and returns a context whose
   * identifiers are normalized (trimmed) before they are used for partitioning,
   * attribution, and idempotency hashing.
   */
  private requireAuthorizedContext(
    context: SalesRequestContext,
    permissionKey: keyof SalesOperationalPermissions,
    operationName: string,
  ): SalesRequestContext {
    if (!context || typeof context !== "object") {
      throw new SalesInputValidationError("context", "Valid SalesRequestContext is required.");
    }
    if (typeof context.userId !== "string" || context.userId.trim() === "") {
      throw new SalesInputValidationError("userId", "Context userId must be a non-empty string.");
    }
    if (typeof context.businessId !== "string" || context.businessId.trim() === "") {
      throw new SalesInputValidationError("businessId", "Context businessId must be a non-empty string.");
    }
    if (!context.operationalPermissions || typeof context.operationalPermissions !== "object") {
      throw new SalesInputValidationError("operationalPermissions", "Operational permissions are required.");
    }

    const normalizedContext: SalesRequestContext = {
      ...context,
      userId: context.userId.trim(),
      businessId: context.businessId.trim(),
    };

    if (normalizedContext.operationalPermissions[permissionKey] !== true) {
      throw new UnauthorizedActorError(
        normalizedContext.userId,
        operationName,
        String(permissionKey),
      );
    }

    return normalizedContext;
  }

  /**
   * Validates the discount permission set before it reaches the discount engine, so a
   * malformed or missing `discountPermissions` value produces a typed validation error
   * instead of an unexpected TypeError.
   */
  private requireValidDiscountPermissions(
    context: SalesRequestContext,
  ): DiscountPermissions {
    const permissions = context.discountPermissions;
    if (!permissions || typeof permissions !== "object") {
      throw new SalesInputValidationError(
        "discountPermissions",
        "Discount permissions are required to select a discount.",
      );
    }

    const requiredFlags = [
      "canApplyConfiguredDiscounts",
      "canApplyNonMatchingRules",
      "canApplyManualDiscounts",
    ] as const;
    for (const flag of requiredFlags) {
      if (typeof permissions[flag] !== "boolean") {
        throw new SalesInputValidationError(
          "discountPermissions",
          `'${flag}' must be a boolean.`,
        );
      }
    }

    const optionalLimits = [
      "maxManualDiscountBasisPoints",
      "maxManualDiscountKobo",
    ] as const;
    for (const limit of optionalLimits) {
      const value = permissions[limit];
      if (
        value !== undefined &&
        (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
      ) {
        throw new SalesInputValidationError(
          "discountPermissions",
          `'${limit}' must be a non-negative safe integer when provided.`,
        );
      }
    }

    return permissions;
  }

  /**
   * Validates a configured rule selection against the business-scoped trusted rule set
   * before the finance engine is invoked. Missing, empty, unknown, stale, disabled,
   * ambiguous or non-applicable rule IDs are rejected with a typed validation error, and
   * permission denials are surfaced as typed authorization errors. A rule is never silently
   * substituted for the requested one.
   */
  private requireTrustedRuleSelection(
    context: SalesRequestContext,
    operationName: string,
    ruleId: unknown,
    trustedRules: readonly DiscountRule[] | undefined,
    lineContext: SaleLineContext,
    permissions: DiscountPermissions,
  ): DiscountRule {
    if (typeof ruleId !== "string" || ruleId.trim() === "") {
      throw new SalesInputValidationError(
        "discountSelection.ruleId",
        "Configured discount rule ID must be a non-empty string.",
      );
    }
    const normalizedRuleId = ruleId.trim();

    if (!trustedRules || trustedRules.length === 0) {
      throw new SalesInputValidationError(
        "discountSelection.ruleId",
        `Discount rule '${normalizedRuleId}' is not available for business '${context.businessId}'.`,
      );
    }

    const matches = trustedRules.filter((rule) => rule.id === normalizedRuleId);
    if (matches.length === 0) {
      throw new SalesInputValidationError(
        "discountSelection.ruleId",
        `Discount rule '${normalizedRuleId}' is unknown or no longer active for business '${context.businessId}'.`,
      );
    }
    if (matches.length > 1) {
      throw new SalesInputValidationError(
        "discountSelection.ruleId",
        `Discount rule '${normalizedRuleId}' is ambiguous within the trusted rule set.`,
      );
    }

    const rule = matches[0];
    if (!rule.enabled) {
      throw new SalesInputValidationError(
        "discountSelection.ruleId",
        `Discount rule '${normalizedRuleId}' is disabled.`,
      );
    }
    if (!isRuleApplicableToScope(rule, lineContext)) {
      throw new SalesInputValidationError(
        "discountSelection.ruleId",
        `Discount rule '${normalizedRuleId}' does not apply to this catalogue item.`,
      );
    }

    if (!permissions.canApplyConfiguredDiscounts) {
      throw new UnauthorizedActorError(
        context.userId,
        operationName,
        "discountPermissions.canApplyConfiguredDiscounts",
      );
    }

    const matchesQuantity = isQuantityInRange(rule, lineContext.quantityUnits);
    if (!matchesQuantity && !permissions.canApplyNonMatchingRules) {
      throw new UnauthorizedActorError(
        context.userId,
        operationName,
        "discountPermissions.canApplyNonMatchingRules",
      );
    }

    if (rule.discount.type === "fixed" && rule.discount.amountKobo > lineContext.subtotalKobo) {
      throw new SalesInputValidationError(
        "discountSelection.ruleId",
        "Discount cannot exceed the sales subtotal.",
      );
    }

    return rule;
  }

  /**
   * Validates a manual discount selection's shape, type, integer bounds and reason before
   * the finance engine is invoked, and surfaces permission denials as typed authorization
   * errors. Malformed client input never reaches the domain as a TypeError.
   */
  private requireManualDiscountSelection(
    context: SalesRequestContext,
    operationName: string,
    discount: unknown,
    reason: unknown,
    permissions: DiscountPermissions,
  ): { discount: DiscountInput; reason: string } {
    if (!discount || typeof discount !== "object" || Array.isArray(discount)) {
      throw new SalesInputValidationError(
        "discountSelection.discount",
        "Manual discount must be a valid discount object.",
      );
    }

    const candidate = discount as { type?: unknown; basisPoints?: unknown; amountKobo?: unknown };
    if (candidate.type === "percentage") {
      if (
        !Number.isSafeInteger(candidate.basisPoints) ||
        (candidate.basisPoints as number) < 0 ||
        (candidate.basisPoints as number) > BASIS_POINTS_SCALE
      ) {
        throw new SalesInputValidationError(
          "discountSelection.discount.basisPoints",
          "Percentage discount must be an integer between 0 and 10,000 basis points.",
        );
      }
    } else if (candidate.type === "fixed") {
      if (
        !Number.isSafeInteger(candidate.amountKobo) ||
        (candidate.amountKobo as number) < 0
      ) {
        throw new SalesInputValidationError(
          "discountSelection.discount.amountKobo",
          "Fixed discount must be a non-negative safe integer in kobo.",
        );
      }
    } else {
      throw new SalesInputValidationError(
        "discountSelection.discount.type",
        "Discount type must be either 'percentage' or 'fixed'.",
      );
    }

    if (typeof reason !== "string" || reason.trim() === "") {
      throw new SalesInputValidationError(
        "discountSelection.reason",
        "Manual discount reason is required.",
      );
    }

    if (!permissions.canApplyManualDiscounts) {
      throw new UnauthorizedActorError(
        context.userId,
        operationName,
        "discountPermissions.canApplyManualDiscounts",
      );
    }

    return { discount: discount as DiscountInput, reason: reason.trim() };
  }

  /**
   * Resolves the trusted discount rule set once per service operation.
   * Returns undefined when no line intent requests a configured rule discount, avoiding
   * an unnecessary provider round-trip. Callers reuse the returned set for every line so a
   * draft with N rule-discounted lines performs exactly one rule fetch.
   */
  private async resolveTrustedRules(
    context: SalesRequestContext,
    intents: readonly SaleLineIntent[],
  ): Promise<readonly DiscountRule[] | undefined> {
    const requiresRules = intents.some(
      (intent) => intent?.discountSelection?.type === "rule",
    );
    if (!requiresRules) {
      return undefined;
    }
    return this.dependencies.discountRuleProvider.getActiveRules(context.businessId);
  }

  /**
   * Constructs an authoritative SaleLine from an operational intent via catalogue and rule providers.
   */
  private async constructLineFromIntent(
    context: SalesRequestContext,
    intent: SaleLineIntent,
    lineId: string,
    appliedAt: string,
    operationName: string,
    trustedRules?: readonly DiscountRule[],
  ): Promise<SaleLine> {
    if (!intent || typeof intent !== "object") {
      throw new SalesInputValidationError("intent", "Sale line intent is required.");
    }
    if (typeof intent.catalogItemId !== "string" || intent.catalogItemId.trim() === "") {
      throw new SalesInputValidationError("catalogItemId", "Must be a non-empty string.");
    }

    const quantityInput = normalizeQuantityInput(intent.quantityInput);

    const details = await this.dependencies.catalogueProvider.getItemDetails(
      context.businessId,
      intent.catalogItemId.trim(),
    );

    // Catalogue records outside the caller's business partition are treated as missing,
    // so the service cannot be used to enumerate another tenant's items. Provider data is
    // untrusted: the returned record must also be the exact item that was requested, and a
    // mismatched ID is treated as missing so the response never reveals another record.
    if (
      !details ||
      !details.item ||
      details.item.businessId !== context.businessId ||
      details.item.id !== intent.catalogItemId.trim()
    ) {
      throw new SalesInputValidationError(
        "catalogItemId",
        `Item '${intent.catalogItemId}' was not found for business '${context.businessId}'.`,
      );
    }

    const availableVariants = details.variants ? [...details.variants] : undefined;

    let variant: CatalogVariant | undefined;
    if (!details.item.hasVariants) {
      // Non-variant items have no variant dimension; a supplied variant ID is unexpected
      // intent and is rejected rather than silently ignored.
      if (typeof intent.variantId === "string" && intent.variantId.trim() !== "") {
        throw new SalesInputValidationError(
          "variantId",
          `Item '${intent.catalogItemId}' does not accept a variant.`,
        );
      }
    } else {
      if (!intent.variantId || typeof intent.variantId !== "string" || intent.variantId.trim() === "") {
        throw new SalesInputValidationError(
          "variantId",
          `Variant is required for item '${intent.catalogItemId}'.`,
        );
      }
      variant = availableVariants?.find((v) => v.id === intent.variantId?.trim());
      if (!variant) {
        throw new SalesInputValidationError(
          "variantId",
          `Variant '${intent.variantId}' is invalid for item '${intent.catalogItemId}'.`,
        );
      }

      // A selected variant must belong to both the authenticated business partition and
      // the selected catalogue item. Provider data is untrusted, so this is verified here
      // as well as by the domain snapshot factory.
      if (
        variant.businessId !== context.businessId ||
        variant.catalogItemId !== details.item.id
      ) {
        throw new SalesInputValidationError(
          "variantId",
          `Variant '${intent.variantId}' does not belong to item '${intent.catalogItemId}' for business '${context.businessId}'.`,
        );
      }
    }

    // Catalogue lifecycle authority: CatalogItem/CatalogVariant expose `status`, and only
    // records in 'active' status may be sold. Disabled or archived records are rejected here
    // before any snapshot arithmetic runs.
    if (!canItemBeSold(details.item, variant)) {
      const blockedStatus =
        variant && variant.status !== "active" ? variant.status : details.item.status;
      throw new SalesInputValidationError(
        "catalogItemId",
        `Item '${intent.catalogItemId}' cannot be sold while its status is '${blockedStatus}'.`,
      );
    }

    const snapshot = details.item.hasVariants
      ? createSaleLineSnapshot({
          item: details.item,
          variant,
          availableVariants,
          category: details.category,
          quantityInput,
        })
      : createSaleLineSnapshot({
          item: details.item,
          category: details.category,
          quantityInput,
        });

    if (intent.discountSelection !== undefined) {
      const selection = intent.discountSelection;
      if (
        !selection ||
        typeof selection !== "object" ||
        typeof selection.type !== "string"
      ) {
        throw new SalesInputValidationError(
          "discountSelection",
          "Discount selection must be an object with a supported type.",
        );
      }

      const discountPermissions = this.requireValidDiscountPermissions(context);
      const lineContext = snapshotToSaleLineContext(snapshot);

      if (selection.type === "rule") {
        const rule = this.requireTrustedRuleSelection(
          context,
          operationName,
          selection.ruleId,
          trustedRules,
          lineContext,
          discountPermissions,
        );
        const lineDiscount: LineDiscountSelection = {
          type: "rule",
          ruleId: rule.id,
          permissions: discountPermissions,
          appliedByUserId: context.userId,
          appliedAt,
        };
        return createSaleLine({
          id: lineId,
          snapshot,
          discountSelection: lineDiscount,
          trustedRules,
        });
      } else if (selection.type === "manual") {
        const validated = this.requireManualDiscountSelection(
          context,
          operationName,
          selection.discount,
          selection.reason,
          discountPermissions,
        );
        const lineDiscount: LineDiscountSelection = {
          type: "manual",
          discount: validated.discount,
          reason: validated.reason,
          permissions: discountPermissions,
          appliedByUserId: context.userId,
          appliedAt,
        };
        return createSaleLine({
          id: lineId,
          snapshot,
          discountSelection: lineDiscount,
        });
      }

      throw new SalesInputValidationError(
        "discountSelection.type",
        `Unsupported discount selection type '${String((selection as { type?: unknown }).type)}'.`,
      );
    }

    return createSaleLine({
      id: lineId,
      snapshot,
    });
  }

  /**
   * Creates a draft sale transaction.
   * Resolves idempotency before catalogue queries to ensure replay independence.
   */
  async createDraft(
    context: SalesRequestContext,
    params: CreateDraftSaleParams = {},
  ): Promise<PersistedSaleTransaction> {
    context = this.requireAuthorizedContext(context, "canCreateDraft", "createDraft");
    params = requireParamsObject<CreateDraftSaleParams>(params, "createDraft");
    const notes = requireOptionalNotes(params.notes);

    let clientPayloadHash: string | undefined;
    let ik: string | undefined;

    if (params.idempotencyKey !== undefined) {
      if (typeof params.idempotencyKey !== "string" || params.idempotencyKey.trim() === "") {
        throw new SalesInputValidationError("idempotencyKey", "Must be a non-empty string.");
      }
      ik = params.idempotencyKey.trim();

      // Canonical client intent hash binds businessId, userId, id, initialLines intent, and notes
      clientPayloadHash = computePayloadHash({
        businessId: context.businessId,
        userId: context.userId,
        id: params.id ?? null,
        initialLines: params.initialLines ?? [],
        notes: notes ?? null,
      });

      // 1. Pre-flight idempotency lookup BEFORE querying catalogue or discount providers
      const existingRecord = await this.dependencies.repository.getIdempotencyRecord({
        businessId: context.businessId,
        operation: IDEMPOTENCY_OPERATIONS.CREATE_DRAFT,
        key: ik,
      });

      if (existingRecord) {
        // Enforce exact canonical payload match
        if (existingRecord.payloadHash !== clientPayloadHash) {
          throw new IdempotencyPayloadMismatchError(ik);
        }
        return existingRecord.transaction;
      }
    }

    // 2. Fresh request path: resolve items and rules now
    const transactionId =
      params.id ??
      (ik ? deriveDeterministicId(context.businessId, ik) : this.idGenerator());

    const createdAt = this.clock();
    const constructedLines: SaleLine[] = [];

    if (params.initialLines && params.initialLines.length > 0) {
      // Fetch active rules exactly once for the whole draft, not once per line.
      const trustedRules = await this.resolveTrustedRules(context, params.initialLines);
      for (let i = 0; i < params.initialLines.length; i++) {
        const intent = params.initialLines[i];
        const lineId = deriveDeterministicId(transactionId, `line-${i}`);
        const line = await this.constructLineFromIntent(
          context,
          intent,
          lineId,
          createdAt,
          "createDraft",
          trustedRules,
        );
        constructedLines.push(line);
      }
    }

    return this.dependencies.repository.createDraft({
      draft: {
        id: transactionId,
        businessId: context.businessId,
        createdByUserId: context.userId,
        createdAt,
        initialLines: constructedLines,
        notes,
      },
      idempotencyKey: ik,
      payloadHash: clientPayloadHash,
    });
  }

  /**
   * Retrieves a single transaction by ID scoped strictly to the caller's business partition.
   * Throws TransactionNotFoundError if missing or owned by another tenant (anti-enumeration).
   */
  async getSaleById(
    context: SalesRequestContext,
    transactionId: string,
  ): Promise<PersistedSaleTransaction> {
    context = this.requireAuthorizedContext(context, "canViewSales", "getSaleById");
    const tId = requireValidTransactionId(transactionId);

    const stored = await this.dependencies.repository.getById(context.businessId, tId);
    if (!stored) {
      throw new TransactionNotFoundError(tId, context.businessId);
    }
    return stored;
  }

  /**
   * Lists transactions scoped strictly to the caller's business partition with optional filtering.
   */
  async listSales(
    context: SalesRequestContext,
    params: ListSalesParams = {},
  ): Promise<PersistedSaleTransaction[]> {
    context = this.requireAuthorizedContext(context, "canViewSales", "listSales");
    params = requireParamsObject<ListSalesParams>(params, "listSales");
    return this.dependencies.repository.list({
      ...params,
      businessId: context.businessId,
    });
  }

  /**
   * Adds an authoritative sale line to an existing draft transaction.
   *
   * Idempotency note: addLineToDraft is intentionally NOT idempotent (deferred for future
   * API-layer work). Client retries are self-protecting only through optimistic concurrency:
   * a replay of a successful call carries a stale expectedVersion and fails with
   * StaleVersionError instead of duplicating a line.
   */
  async addLineToDraft(
    context: SalesRequestContext,
    params: AddLineToDraftParams,
  ): Promise<PersistedSaleTransaction> {
    context = this.requireAuthorizedContext(context, "canUpdateDraft", "addLineToDraft");
    params = requireParamsObject<AddLineToDraftParams>(params, "addLineToDraft");
    const expectedVersion = requireValidExpectedVersion(params.expectedVersion);
    const transactionId = requireValidTransactionId(params.transactionId);

    const stored = await this.dependencies.repository.getById(context.businessId, transactionId);
    if (!stored) {
      throw new TransactionNotFoundError(transactionId, context.businessId);
    }

    if (stored.version !== expectedVersion) {
      throw new StaleVersionError(transactionId, expectedVersion, stored.version);
    }

    if (stored.status !== "draft") {
      throw new InvalidTransactionStateError(
        transactionId,
        `Cannot add line to transaction in '${stored.status}' status.`,
      );
    }

    const appliedAt = this.clock();
    const lineId = this.idGenerator();
    const trustedRules = await this.resolveTrustedRules(context, [params.line]);
    const newLine = await this.constructLineFromIntent(
      context,
      params.line,
      lineId,
      appliedAt,
      "addLineToDraft",
      trustedRules,
    );

    // Totals, line identity and financial invariants are owned by the sales domain.
    const updatedTransaction = addLineToSale(stored, newLine);

    return this.dependencies.repository.updateDraft({
      transaction: updatedTransaction,
      expectedVersion,
    });
  }

  /**
   * Removes a line item from an existing draft and recalculates totals using domain arithmetic.
   *
   * Idempotency note: removeLineFromDraft is intentionally NOT idempotent (deferred for future
   * API-layer work); replay safety relies on the expectedVersion optimistic concurrency check.
   */
  async removeLineFromDraft(
    context: SalesRequestContext,
    params: RemoveLineFromDraftParams,
  ): Promise<PersistedSaleTransaction> {
    context = this.requireAuthorizedContext(context, "canUpdateDraft", "removeLineFromDraft");
    params = requireParamsObject<RemoveLineFromDraftParams>(params, "removeLineFromDraft");
    const expectedVersion = requireValidExpectedVersion(params.expectedVersion);
    const transactionId = requireValidTransactionId(params.transactionId);

    if (typeof params.lineId !== "string" || params.lineId.trim() === "") {
      throw new SalesInputValidationError("lineId", "Line ID must be a non-empty string.");
    }
    const lineId = params.lineId.trim();

    const stored = await this.dependencies.repository.getById(context.businessId, transactionId);
    if (!stored) {
      throw new TransactionNotFoundError(transactionId, context.businessId);
    }

    if (stored.version !== expectedVersion) {
      throw new StaleVersionError(transactionId, expectedVersion, stored.version);
    }

    if (stored.status !== "draft") {
      throw new InvalidTransactionStateError(
        transactionId,
        `Cannot remove line from transaction in '${stored.status}' status.`,
      );
    }

    const lineExists = stored.lines.some((l) => l.id === lineId);
    if (!lineExists) {
      throw new SalesInputValidationError(
        "lineId",
        `Line '${lineId}' does not exist on transaction '${transactionId}'.`,
      );
    }

    // Totals, line identity and financial invariants are owned by the sales domain.
    const updatedTransaction = removeLineFromSale(stored, lineId);

    return this.dependencies.repository.updateDraft({
      transaction: updatedTransaction,
      expectedVersion,
    });
  }

  /**
   * Updates notes on an existing draft transaction.
   *
   * Idempotency note: updateDraftNotes is intentionally NOT idempotent (deferred for future
   * API-layer work); replay safety relies on the expectedVersion optimistic concurrency check.
   */
  async updateDraftNotes(
    context: SalesRequestContext,
    params: UpdateDraftNotesParams,
  ): Promise<PersistedSaleTransaction> {
    context = this.requireAuthorizedContext(context, "canUpdateDraft", "updateDraftNotes");
    params = requireParamsObject<UpdateDraftNotesParams>(params, "updateDraftNotes");
    const notes = requireOptionalNotes(params.notes);
    const expectedVersion = requireValidExpectedVersion(params.expectedVersion);
    const transactionId = requireValidTransactionId(params.transactionId);

    const stored = await this.dependencies.repository.getById(context.businessId, transactionId);
    if (!stored) {
      throw new TransactionNotFoundError(transactionId, context.businessId);
    }

    if (stored.version !== expectedVersion) {
      throw new StaleVersionError(transactionId, expectedVersion, stored.version);
    }

    if (stored.status !== "draft") {
      throw new InvalidTransactionStateError(
        transactionId,
        `Cannot update notes on transaction in '${stored.status}' status.`,
      );
    }

    const updatedTransaction = updateSaleNotes(stored, notes);

    return this.dependencies.repository.updateDraft({
      transaction: updatedTransaction,
      expectedVersion,
    });
  }

  /**
   * Finalizes and completes a draft sale transaction.
   * Enforces strict 5-step precedence on idempotency replay.
   */
  async completeSale(
    context: SalesRequestContext,
    params: CompleteSaleParams,
  ): Promise<PersistedSaleTransaction> {
    context = this.requireAuthorizedContext(context, "canCompleteSale", "completeSale");
    params = requireParamsObject<CompleteSaleParams>(params, "completeSale");
    const expectedVersion = requireValidExpectedVersion(params.expectedVersion);
    const transactionId = requireValidTransactionId(params.transactionId);

    let completionPayloadHash: string | undefined;
    let ik: string | undefined;

    if (params.idempotencyKey !== undefined) {
      if (typeof params.idempotencyKey !== "string" || params.idempotencyKey.trim() === "") {
        throw new SalesInputValidationError("idempotencyKey", "Must be a non-empty string.");
      }
      ik = params.idempotencyKey.trim();

      completionPayloadHash = computePayloadHash({
        businessId: context.businessId,
        userId: context.userId,
        transactionId,
        expectedVersion,
      });

      const existingRecord = await this.dependencies.repository.getIdempotencyRecord({
        businessId: context.businessId,
        operation: IDEMPOTENCY_OPERATIONS.COMPLETE,
        key: ik,
      });

      if (existingRecord) {
        // Step 1: Transaction ID match
        if (existingRecord.transaction.id !== transactionId) {
          throw new IdempotencyPayloadMismatchError(ik);
        }

        // Step 2: Actor ownership check against original completing user
        if (existingRecord.transaction.completedByUserId !== context.userId) {
          throw new IdempotencyPayloadMismatchError(ik);
        }

        // Step 3: Expected version check against original expected version (cached.version - 1)
        if (expectedVersion !== existingRecord.transaction.version - 1) {
          throw new StaleVersionError(
            transactionId,
            expectedVersion,
            existingRecord.transaction.version,
          );
        }

        // Step 4: Canonical intent hash verification
        if (existingRecord.payloadHash !== completionPayloadHash) {
          throw new IdempotencyPayloadMismatchError(ik);
        }

        // Step 5: Exact replay returns cached record without draft operations or version bump
        return existingRecord.transaction;
      }
    }

    // Fresh completion path
    const stored = await this.dependencies.repository.getById(context.businessId, transactionId);
    if (!stored) {
      throw new TransactionNotFoundError(transactionId, context.businessId);
    }

    if (stored.status === "completed") {
      if (stored.version !== expectedVersion) {
        throw new StaleVersionError(transactionId, expectedVersion, stored.version);
      }
      throw new InvalidTransactionStateError(
        transactionId,
        "Cannot complete transaction in 'completed' status.",
      );
    }

    if (stored.status !== "draft") {
      throw new InvalidTransactionStateError(
        transactionId,
        `Cannot complete transaction in '${stored.status}' status.`,
      );
    }

    if (stored.version !== expectedVersion) {
      throw new StaleVersionError(transactionId, expectedVersion, stored.version);
    }

    if (stored.lines.length === 0) {
      throw new EmptyDraftCompletionError(transactionId);
    }

    const completedAt = this.clock();
    const completedDomainTx = completeDomainSale(stored, {
      completedByUserId: context.userId,
      completedAt,
    });

    return this.dependencies.repository.complete({
      transaction: completedDomainTx,
      expectedVersion,
      idempotencyKey: ik,
      payloadHash: completionPayloadHash,
    });
  }

  /**
   * Cancels an existing completed sale transaction.
   * Enforces strict 5-step precedence on idempotency replay.
   */
  async cancelSale(
    context: SalesRequestContext,
    params: CancelSaleParams,
  ): Promise<PersistedSaleTransaction> {
    context = this.requireAuthorizedContext(context, "canCancelSale", "cancelSale");
    params = requireParamsObject<CancelSaleParams>(params, "cancelSale");
    const expectedVersion = requireValidExpectedVersion(params.expectedVersion);
    const transactionId = requireValidTransactionId(params.transactionId);

    if (typeof params.cancellationReason !== "string" || params.cancellationReason.trim() === "") {
      throw new SalesInputValidationError("cancellationReason", "Cancellation reason is required.");
    }
    const cancellationReason = params.cancellationReason.trim();

    let cancellationPayloadHash: string | undefined;
    let ik: string | undefined;

    if (params.idempotencyKey !== undefined) {
      if (typeof params.idempotencyKey !== "string" || params.idempotencyKey.trim() === "") {
        throw new SalesInputValidationError("idempotencyKey", "Must be a non-empty string.");
      }
      ik = params.idempotencyKey.trim();

      cancellationPayloadHash = computePayloadHash({
        businessId: context.businessId,
        userId: context.userId,
        transactionId,
        expectedVersion,
        cancellationReason,
      });

      const existingRecord = await this.dependencies.repository.getIdempotencyRecord({
        businessId: context.businessId,
        operation: IDEMPOTENCY_OPERATIONS.CANCEL,
        key: ik,
      });

      if (existingRecord) {
        // Step 1: Transaction ID match
        if (existingRecord.transaction.id !== transactionId) {
          throw new IdempotencyPayloadMismatchError(ik);
        }

        // Step 2: Actor ownership check against original cancelling user
        if (existingRecord.transaction.cancelledByUserId !== context.userId) {
          throw new IdempotencyPayloadMismatchError(ik);
        }

        // Step 3: Expected version check against original expected version (cached.version - 1)
        if (expectedVersion !== existingRecord.transaction.version - 1) {
          throw new StaleVersionError(
            transactionId,
            expectedVersion,
            existingRecord.transaction.version,
          );
        }

        // Step 4: Canonical intent hash verification (catches reason modifications)
        if (existingRecord.payloadHash !== cancellationPayloadHash) {
          throw new IdempotencyPayloadMismatchError(ik);
        }

        // Step 5: Exact replay returns cached record without version bump
        return existingRecord.transaction;
      }
    }

    // Fresh cancellation path
    const stored = await this.dependencies.repository.getById(context.businessId, transactionId);
    if (!stored) {
      throw new TransactionNotFoundError(transactionId, context.businessId);
    }

    if (stored.status === "cancelled") {
      if (stored.version !== expectedVersion) {
        throw new StaleVersionError(transactionId, expectedVersion, stored.version);
      }
      throw new InvalidTransactionStateError(
        transactionId,
        "Transaction is already cancelled.",
      );
    }

    if (stored.status !== "completed") {
      throw new InvalidTransactionStateError(
        transactionId,
        `Cannot cancel transaction in '${stored.status}' status. Only completed transactions can be cancelled.`,
      );
    }

    if (stored.version !== expectedVersion) {
      throw new StaleVersionError(transactionId, expectedVersion, stored.version);
    }

    const cancelledAt = this.clock();
    const cancelledDomainTx = cancelDomainSale(stored, {
      cancelledByUserId: context.userId,
      cancelledAt,
      cancellationReason,
    });

    return this.dependencies.repository.cancel({
      transaction: cancelledDomainTx,
      expectedVersion,
      idempotencyKey: ik,
      payloadHash: cancellationPayloadHash,
    });
  }
}
