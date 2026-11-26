/**
 * FundFlox In-Memory Sales Repository Adapter
 *
 * Implements the SalesRepository interface in-memory with optimistic concurrency control,
 * deterministic SHA-256 idempotency, per-business sequential sale numbering,
 * strict financial integrity verification, testable clock boundary, and deep immutability.
 */

import type {
  DiscountRuleScope,
} from "../../finance/discountRules";
import type {
  SaleTransaction,
  SaleLine,
  SaleLineDiscountSnapshot,
} from "../transactions";
import {
  createDraftSale,
  validateIsoTimestamp,
  validateSaleTransaction,
} from "../transactions";
import type {
  SalesRepository,
  PersistedSaleTransaction,
  CreateDraftSaleRepositoryParams,
  UpdateDraftSaleRepositoryParams,
  CompleteSaleRepositoryParams,
  CancelSaleRepositoryParams,
  ListSalesRepositoryParams,
  IdempotencyLookupParams,
  PersistedIdempotencyRecord,
  IdempotencyOperation,
} from "../repository";
import { IDEMPOTENCY_OPERATIONS } from "../repository";
import {
  SalesInputValidationError,
  FinancialIntegrityViolationError,
  TransactionNotFoundError,
  DuplicateTransactionError,
  StaleVersionError,
  ImmutableIdentityViolationError,
  IdempotencyPayloadMismatchError,
  InvalidTransactionStateError,
  UnauthorizedBusinessError,
} from "../errors";
import { canonicalizeJson, computePayloadHash } from "../payloadHash";

/**
 * Clock provider function for repository audit timestamps.
 */
export type ClockFunction = () => string;

// Canonicalisation and hashing live in a storage-neutral module; they are re-exported
// here so existing adapter consumers keep a stable import path.
export { canonicalizeJson, computePayloadHash };

/**
 * Validates and normalizes businessId.
 */
function requireValidBusinessId(businessId: unknown): string {
  if (typeof businessId !== "string" || businessId.trim() === "") {
    throw new SalesInputValidationError("businessId", "Must be a non-empty string.");
  }
  return businessId.trim();
}

/**
 * Validates and normalizes transactionId.
 */
function requireValidTransactionId(transactionId: unknown): string {
  if (typeof transactionId !== "string" || transactionId.trim() === "") {
    throw new SalesInputValidationError("transactionId", "Must be a non-empty string.");
  }
  return transactionId.trim();
}

/**
 * Validates expectedVersion.
 */
function requireValidExpectedVersion(version: unknown): number {
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) {
    throw new SalesInputValidationError("expectedVersion", "Must be a positive safe integer.");
  }
  return version;
}

/**
 * Recursively freezes an object and all nested properties to guarantee deep immutability.
 */
function deepFreeze<T>(obj: T): T {
  if (obj === null || typeof obj !== "object") {
    return obj;
  }

  Object.freeze(obj);

  for (const key of Object.keys(obj)) {
    const val = (obj as Record<string, unknown>)[key];
    if (val !== null && typeof val === "object" && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }

  return obj;
}

/**
 * Clones a discount snapshot defensively.
 */
function cloneDiscount(discount: SaleLineDiscountSnapshot | undefined): SaleLineDiscountSnapshot | undefined {
  if (!discount) return undefined;
  if (discount.source === "rule") {
    return {
      source: "rule",
      ruleId: discount.ruleId,
      ruleName: discount.ruleName,
      scope: { ...discount.scope },
      discountType: discount.discountType,
      configuredValue: discount.configuredValue,
      discountKobo: discount.discountKobo,
      appliedByUserId: discount.appliedByUserId,
      appliedAt: discount.appliedAt,
      isQuantityOverride: discount.isQuantityOverride,
    };
  }
  return {
    source: "manual",
    discountType: discount.discountType,
    enteredValue: discount.enteredValue,
    discountKobo: discount.discountKobo,
    reason: discount.reason,
    appliedByUserId: discount.appliedByUserId,
    appliedAt: discount.appliedAt,
  };
}

/**
 * Clones a sale line defensively.
 */
function cloneLine(line: SaleLine): SaleLine {
  return {
    id: line.id,
    itemSnapshot: { ...line.itemSnapshot },
    subtotalKobo: line.subtotalKobo,
    discountApplied: cloneDiscount(line.discountApplied),
    discountKobo: line.discountKobo,
    lineTotalKobo: line.lineTotalKobo,
  };
}

/**
 * Deep clones and deeply freezes a persisted transaction so internal storage is completely isolated from callers.
 */
function clonePersistedTransaction(tx: PersistedSaleTransaction): PersistedSaleTransaction {
  const cloned: PersistedSaleTransaction = {
    id: tx.id,
    businessId: tx.businessId,
    saleNumber: tx.saleNumber,
    status: tx.status,
    lines: tx.lines.map(cloneLine),
    subtotalKobo: tx.subtotalKobo,
    discountTotalKobo: tx.discountTotalKobo,
    totalKobo: tx.totalKobo,
    createdByUserId: tx.createdByUserId,
    createdAt: tx.createdAt,
    completedByUserId: tx.completedByUserId,
    completedAt: tx.completedAt,
    cancelledByUserId: tx.cancelledByUserId,
    cancelledAt: tx.cancelledAt,
    cancellationReason: tx.cancellationReason,
    notes: tx.notes,
    version: tx.version,
    updatedAt: tx.updatedAt,
  };
  return deepFreeze(cloned);
}

/**
 * Compares two DiscountRuleScope objects field by field.
 */
function areDiscountScopesEqual(a: DiscountRuleScope, b: DiscountRuleScope): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "variant" && b.type === "variant") return a.variantId === b.variantId;
  if (a.type === "catalogItem" && b.type === "catalogItem") return a.catalogItemId === b.catalogItemId;
  if (a.type === "category" && b.type === "category") return a.categoryId === b.categoryId;
  if (a.type === "business" && b.type === "business") return true;
  return false;
}

/**
 * Asserts that immutable identity fields were not altered.
 */
function assertImmutableIdentity(stored: PersistedSaleTransaction, incoming: SaleTransaction): void {
  if (incoming.id !== stored.id) {
    throw new ImmutableIdentityViolationError("id", stored.id, incoming.id);
  }
  if (incoming.businessId !== stored.businessId) {
    throw new ImmutableIdentityViolationError("businessId", stored.businessId, incoming.businessId);
  }
  if (incoming.saleNumber !== stored.saleNumber) {
    throw new ImmutableIdentityViolationError("saleNumber", stored.saleNumber, incoming.saleNumber);
  }
  if (incoming.createdAt !== stored.createdAt) {
    throw new ImmutableIdentityViolationError("createdAt", stored.createdAt, incoming.createdAt);
  }
  if (incoming.createdByUserId !== stored.createdByUserId) {
    throw new ImmutableIdentityViolationError(
      "createdByUserId",
      stored.createdByUserId,
      incoming.createdByUserId,
    );
  }
}

/**
 * Asserts that a single sale line's financial fields are identical to the stored line.
 */
function assertLineFinancialsEqual(
  sLine: SaleLine,
  iLine: SaleLine,
  transactionId: string,
): void {
  if (iLine.subtotalKobo !== sLine.subtotalKobo) {
    throw new FinancialIntegrityViolationError(
      transactionId,
      `Line '${sLine.id}' subtotal mismatch: expected ${sLine.subtotalKobo}, received ${iLine.subtotalKobo}.`,
    );
  }
  if (iLine.discountKobo !== sLine.discountKobo) {
    throw new FinancialIntegrityViolationError(
      transactionId,
      `Line '${sLine.id}' discount mismatch: expected ${sLine.discountKobo}, received ${iLine.discountKobo}.`,
    );
  }
  if (iLine.lineTotalKobo !== sLine.lineTotalKobo) {
    throw new FinancialIntegrityViolationError(
      transactionId,
      `Line '${sLine.id}' lineTotalKobo mismatch: expected ${sLine.lineTotalKobo}, received ${iLine.lineTotalKobo}.`,
    );
  }

  const sSnap = sLine.itemSnapshot;
  const iSnap = iLine.itemSnapshot;
  if (
    iSnap.businessId !== sSnap.businessId ||
    iSnap.catalogItemId !== sSnap.catalogItemId ||
    iSnap.variantId !== sSnap.variantId ||
    iSnap.categoryId !== sSnap.categoryId ||
    iSnap.unitPriceKobo !== sSnap.unitPriceKobo ||
    iSnap.quantityUnits !== sSnap.quantityUnits ||
    iSnap.allowFractionalQuantity !== sSnap.allowFractionalQuantity ||
    iSnap.subtotalKobo !== sSnap.subtotalKobo
  ) {
    throw new FinancialIntegrityViolationError(
      transactionId,
      `Line '${sLine.id}' itemSnapshot data mismatch.`,
    );
  }

  const sDisc = sLine.discountApplied;
  const iDisc = iLine.discountApplied;
  if ((sDisc && !iDisc) || (!sDisc && iDisc)) {
    throw new FinancialIntegrityViolationError(
      transactionId,
      `Line '${sLine.id}' discount presence mismatch.`,
    );
  }

  if (sDisc && iDisc) {
    if (sDisc.source !== iDisc.source) {
      throw new FinancialIntegrityViolationError(
        transactionId,
        `Line '${sLine.id}' discount source mismatch.`,
      );
    }
    if (sDisc.source === "rule" && iDisc.source === "rule") {
      if (
        sDisc.ruleId !== iDisc.ruleId ||
        sDisc.ruleName !== iDisc.ruleName ||
        !areDiscountScopesEqual(sDisc.scope, iDisc.scope) ||
        sDisc.discountType !== iDisc.discountType ||
        sDisc.configuredValue !== iDisc.configuredValue ||
        sDisc.discountKobo !== iDisc.discountKobo ||
        sDisc.appliedByUserId !== iDisc.appliedByUserId ||
        sDisc.appliedAt !== iDisc.appliedAt ||
        sDisc.isQuantityOverride !== iDisc.isQuantityOverride
      ) {
        throw new FinancialIntegrityViolationError(
          transactionId,
          `Line '${sLine.id}' rule discount details mismatch.`,
        );
      }
    } else if (sDisc.source === "manual" && iDisc.source === "manual") {
      if (
        sDisc.discountType !== iDisc.discountType ||
        sDisc.enteredValue !== iDisc.enteredValue ||
        sDisc.discountKobo !== iDisc.discountKobo ||
        sDisc.reason !== iDisc.reason ||
        sDisc.appliedByUserId !== iDisc.appliedByUserId ||
        sDisc.appliedAt !== iDisc.appliedAt
      ) {
        throw new FinancialIntegrityViolationError(
          transactionId,
          `Line '${sLine.id}' manual discount details mismatch.`,
        );
      }
    }
  }
}

/**
 * Asserts that any line carried over into a draft update is financially identical to the
 * stored line. Draft updates may add or remove lines, but must never rewrite the financial
 * snapshot, discount history, or totals of an existing line.
 */
function assertPreservedExistingLines(
  stored: PersistedSaleTransaction,
  incoming: SaleTransaction,
): void {
  const storedById = new Map(stored.lines.map((line) => [line.id, line]));

  for (const line of incoming.lines) {
    const original = storedById.get(line.id);
    if (!original) {
      continue;
    }
    assertLineFinancialsEqual(original, line, incoming.id);
  }
}

/**
 * Asserts that lines, snapshots, discounts, and totals are preserved identically.
 */
function assertFinancialIntegrity(stored: PersistedSaleTransaction, incoming: SaleTransaction): void {
  if (incoming.lines.length !== stored.lines.length) {
    throw new FinancialIntegrityViolationError(
      incoming.id,
      `Sale lines count mismatch: expected ${stored.lines.length}, received ${incoming.lines.length}.`,
    );
  }

  for (let i = 0; i < stored.lines.length; i++) {
    const sLine = stored.lines[i];
    const iLine = incoming.lines[i];

    if (iLine.id !== sLine.id) {
      throw new FinancialIntegrityViolationError(
        incoming.id,
        `Line ID mismatch at index ${i}: expected '${sLine.id}', received '${iLine.id}'.`,
      );
    }

    assertLineFinancialsEqual(sLine, iLine, incoming.id);
  }

  if (incoming.subtotalKobo !== stored.subtotalKobo) {
    throw new FinancialIntegrityViolationError(
      incoming.id,
      `Transaction subtotal mismatch: expected ${stored.subtotalKobo}, received ${incoming.subtotalKobo}.`,
    );
  }
  if (incoming.discountTotalKobo !== stored.discountTotalKobo) {
    throw new FinancialIntegrityViolationError(
      incoming.id,
      `Transaction discount total mismatch: expected ${stored.discountTotalKobo}, received ${incoming.discountTotalKobo}.`,
    );
  }
  if (incoming.totalKobo !== stored.totalKobo) {
    throw new FinancialIntegrityViolationError(
      incoming.id,
      `Transaction total mismatch: expected ${stored.totalKobo}, received ${incoming.totalKobo}.`,
    );
  }
}

/**
 * Concurrency-safe, hardened in-memory sales repository adapter.
 */
export class InMemorySalesRepository implements SalesRepository {
  private transactions = new Map<string, PersistedSaleTransaction>();
  private saleSequences = new Map<string, number>();
  private idempotencyRecords = new Map<
    string,
    { payloadHash: string; transaction: PersistedSaleTransaction }
  >();

  constructor(private readonly clock: ClockFunction = () => new Date().toISOString()) {}

  /**
   * Resets all in-memory store state. Excluded from SalesRepository interface contract.
   */
  clear(): void {
    this.transactions.clear();
    this.saleSequences.clear();
    this.idempotencyRecords.clear();
  }

  private storageKey(businessId: string, transactionId: string): string {
    return JSON.stringify([businessId, transactionId]);
  }

  private idempotencyKey(businessId: string, operation: IdempotencyOperation, key: string): string {
    return JSON.stringify([businessId, operation, key]);
  }

  async getIdempotencyRecord(params: IdempotencyLookupParams): Promise<PersistedIdempotencyRecord | null> {
    if (!params) {
      throw new SalesInputValidationError("params", "Idempotency lookup parameters are required.");
    }

    const businessId = requireValidBusinessId(params.businessId);
    if (!params.operation || !Object.values(IDEMPOTENCY_OPERATIONS).includes(params.operation)) {
      throw new SalesInputValidationError("operation", "Invalid or unsupported idempotency operation.");
    }
    if (typeof params.key !== "string" || params.key.trim() === "") {
      throw new SalesInputValidationError("key", "Must be a non-empty string.");
    }

    const ikey = this.idempotencyKey(businessId, params.operation, params.key.trim());
    const record = this.idempotencyRecords.get(ikey);
    if (!record) {
      return null;
    }

    return {
      payloadHash: record.payloadHash,
      transaction: clonePersistedTransaction(record.transaction),
    };
  }

  async createDraft(params: CreateDraftSaleRepositoryParams): Promise<PersistedSaleTransaction> {
    if (!params || !params.draft) {
      throw new SalesInputValidationError("draft", "Draft parameters are required.");
    }

    const businessId = requireValidBusinessId(params.draft.businessId);
    const transactionId = requireValidTransactionId(params.draft.id);

    // Idempotency check
    if (params.idempotencyKey !== undefined) {
      if (typeof params.idempotencyKey !== "string" || params.idempotencyKey.trim() === "") {
        throw new SalesInputValidationError("idempotencyKey", "Must be a non-empty string.");
      }
      const ik = params.idempotencyKey.trim();
      const payloadHash = params.payloadHash ?? computePayloadHash(params.draft);
      const ikey = this.idempotencyKey(businessId, IDEMPOTENCY_OPERATIONS.CREATE_DRAFT, ik);
      const existing = this.idempotencyRecords.get(ikey);

      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new IdempotencyPayloadMismatchError(ik);
        }
        return clonePersistedTransaction(existing.transaction);
      }
    }

    const key = this.storageKey(businessId, transactionId);
    if (this.transactions.has(key)) {
      throw new DuplicateTransactionError(transactionId, businessId);
    }

    // Allocate sequential sale number for this business
    const currentSeq = this.saleSequences.get(businessId) ?? 0;
    const nextSeq = currentSeq + 1;
    this.saleSequences.set(businessId, nextSeq);
    const saleNumber = `SO-${String(nextSeq).padStart(6, "0")}`;

    // Construct domain draft using existing factory
    const domainDraft = createDraftSale({
      ...params.draft,
      saleNumber,
    });

    const persisted: PersistedSaleTransaction = {
      ...domainDraft,
      version: 1,
      updatedAt: this.clock(),
    };

    const storedCopy = clonePersistedTransaction(persisted);
    this.transactions.set(key, storedCopy);

    if (params.idempotencyKey !== undefined) {
      const ik = params.idempotencyKey.trim();
      const payloadHash = params.payloadHash ?? computePayloadHash(params.draft);
      const ikey = this.idempotencyKey(businessId, IDEMPOTENCY_OPERATIONS.CREATE_DRAFT, ik);
      this.idempotencyRecords.set(ikey, { payloadHash, transaction: storedCopy });
    }

    return clonePersistedTransaction(storedCopy);
  }

  async getById(businessId: string, transactionId: string): Promise<PersistedSaleTransaction | null> {
    const bId = requireValidBusinessId(businessId);
    const tId = requireValidTransactionId(transactionId);
    const key = this.storageKey(bId, tId);
    const record = this.transactions.get(key);
    if (!record) {
      return null;
    }
    return clonePersistedTransaction(record);
  }

  async list(params: ListSalesRepositoryParams): Promise<PersistedSaleTransaction[]> {
    if (!params) {
      throw new SalesInputValidationError("params", "List parameters are required.");
    }

    const businessId = requireValidBusinessId(params.businessId);

    let limit = 50;
    if (params.limit !== undefined) {
      if (typeof params.limit !== "number" || !Number.isSafeInteger(params.limit) || params.limit < 1 || params.limit > 100) {
        throw new SalesInputValidationError("limit", "Must be a safe integer between 1 and 100.");
      }
      limit = params.limit;
    }

    let offset = 0;
    if (params.offset !== undefined) {
      if (typeof params.offset !== "number" || !Number.isSafeInteger(params.offset) || params.offset < 0) {
        throw new SalesInputValidationError("offset", "Must be a non-negative safe integer.");
      }
      offset = params.offset;
    }

    if (params.fromDate !== undefined) {
      try {
        validateIsoTimestamp(params.fromDate, "fromDate");
      } catch {
        throw new SalesInputValidationError("fromDate", "Must be a valid ISO 8601 calendar timestamp.");
      }
    }

    if (params.toDate !== undefined) {
      try {
        validateIsoTimestamp(params.toDate, "toDate");
      } catch {
        throw new SalesInputValidationError("toDate", "Must be a valid ISO 8601 calendar timestamp.");
      }
    }

    if (params.fromDate && params.toDate) {
      if (Date.parse(params.fromDate) > Date.parse(params.toDate)) {
        throw new SalesInputValidationError("dateRange", "fromDate must not be later than toDate.");
      }
    }

    const matched: PersistedSaleTransaction[] = [];
    for (const record of this.transactions.values()) {
      if (record.businessId !== businessId) {
        continue;
      }
      if (params.status && record.status !== params.status) {
        continue;
      }
      if (params.fromDate && Date.parse(record.createdAt) < Date.parse(params.fromDate)) {
        continue;
      }
      if (params.toDate && Date.parse(record.createdAt) > Date.parse(params.toDate)) {
        continue;
      }
      matched.push(record);
    }

    // Deterministic sort: ascending createdAt then ascending id
    matched.sort((a, b) => {
      const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });

    const paginated = matched.slice(offset, offset + limit);
    return paginated.map(clonePersistedTransaction);
  }

  async updateDraft(params: UpdateDraftSaleRepositoryParams): Promise<PersistedSaleTransaction> {
    if (!params || !params.transaction) {
      throw new SalesInputValidationError("transaction", "Transaction parameter is required.");
    }

    const businessId = requireValidBusinessId(params.transaction.businessId);
    const transactionId = requireValidTransactionId(params.transaction.id);
    const expectedVersion = requireValidExpectedVersion(params.expectedVersion);

    const key = this.storageKey(businessId, transactionId);
    const stored = this.transactions.get(key);

    if (!stored) {
      for (const record of this.transactions.values()) {
        if (record.id === transactionId && record.businessId !== businessId) {
          throw new UnauthorizedBusinessError(businessId, record.businessId);
        }
      }
      throw new TransactionNotFoundError(transactionId, businessId);
    }

    if (stored.businessId !== businessId) {
      throw new UnauthorizedBusinessError(businessId, stored.businessId);
    }

    if (stored.version !== expectedVersion) {
      throw new StaleVersionError(transactionId, expectedVersion, stored.version);
    }

    if (stored.status !== "draft") {
      throw new InvalidTransactionStateError(
        transactionId,
        `Cannot update transaction in '${stored.status}' status.`,
      );
    }

    if (params.transaction.status !== "draft") {
      throw new InvalidTransactionStateError(
        transactionId,
        `Cannot update draft to '${params.transaction.status}' status through updateDraft.`,
      );
    }

    assertImmutableIdentity(stored, params.transaction);
    assertPreservedExistingLines(stored, params.transaction);

    // Revalidate the complete financial model at the persistence boundary so a caller that
    // bypasses the service cannot persist altered totals or internally inconsistent lines.
    try {
      validateSaleTransaction(params.transaction);
    } catch (error) {
      throw new FinancialIntegrityViolationError(
        transactionId,
        error instanceof Error
          ? error.message
          : "Sale transaction failed financial invariant validation.",
      );
    }

    const updated: PersistedSaleTransaction = {
      ...params.transaction,
      version: stored.version + 1,
      updatedAt: this.clock(),
    };

    const storedCopy = clonePersistedTransaction(updated);
    this.transactions.set(key, storedCopy);
    return clonePersistedTransaction(storedCopy);
  }

  async complete(params: CompleteSaleRepositoryParams): Promise<PersistedSaleTransaction> {
    if (!params || !params.transaction) {
      throw new SalesInputValidationError("transaction", "Transaction parameter is required.");
    }

    const businessId = requireValidBusinessId(params.transaction.businessId);
    const transactionId = requireValidTransactionId(params.transaction.id);
    const expectedVersion = requireValidExpectedVersion(params.expectedVersion);

    // Idempotency check
    if (params.idempotencyKey !== undefined) {
      if (typeof params.idempotencyKey !== "string" || params.idempotencyKey.trim() === "") {
        throw new SalesInputValidationError("idempotencyKey", "Must be a non-empty string.");
      }
      const ik = params.idempotencyKey.trim();
      const payloadHash = params.payloadHash ?? computePayloadHash(params.transaction);
      const ikey = this.idempotencyKey(businessId, IDEMPOTENCY_OPERATIONS.COMPLETE, ik);
      const existing = this.idempotencyRecords.get(ikey);

      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new IdempotencyPayloadMismatchError(ik);
        }
        return clonePersistedTransaction(existing.transaction);
      }
    }

    const key = this.storageKey(businessId, transactionId);
    const stored = this.transactions.get(key);

    if (!stored) {
      for (const record of this.transactions.values()) {
        if (record.id === transactionId && record.businessId !== businessId) {
          throw new UnauthorizedBusinessError(businessId, record.businessId);
        }
      }
      throw new TransactionNotFoundError(transactionId, businessId);
    }

    if (stored.businessId !== businessId) {
      throw new UnauthorizedBusinessError(businessId, stored.businessId);
    }

    if (stored.version !== expectedVersion) {
      throw new StaleVersionError(transactionId, expectedVersion, stored.version);
    }

    if (stored.status !== "draft") {
      throw new InvalidTransactionStateError(
        transactionId,
        `Cannot complete transaction in '${stored.status}' status.`,
      );
    }

    if (params.transaction.status !== "completed") {
      throw new InvalidTransactionStateError(
        transactionId,
        `Expected completed transaction status, received '${params.transaction.status}'.`,
      );
    }

    assertImmutableIdentity(stored, params.transaction);
    assertFinancialIntegrity(stored, params.transaction);

    const updated: PersistedSaleTransaction = {
      ...params.transaction,
      version: stored.version + 1,
      updatedAt: this.clock(),
    };

    const storedCopy = clonePersistedTransaction(updated);
    this.transactions.set(key, storedCopy);

    if (params.idempotencyKey !== undefined) {
      const ik = params.idempotencyKey.trim();
      const payloadHash = params.payloadHash ?? computePayloadHash(params.transaction);
      const ikey = this.idempotencyKey(businessId, IDEMPOTENCY_OPERATIONS.COMPLETE, ik);
      this.idempotencyRecords.set(ikey, { payloadHash, transaction: storedCopy });
    }

    return clonePersistedTransaction(storedCopy);
  }

  async cancel(params: CancelSaleRepositoryParams): Promise<PersistedSaleTransaction> {
    if (!params || !params.transaction) {
      throw new SalesInputValidationError("transaction", "Transaction parameter is required.");
    }

    const businessId = requireValidBusinessId(params.transaction.businessId);
    const transactionId = requireValidTransactionId(params.transaction.id);
    const expectedVersion = requireValidExpectedVersion(params.expectedVersion);

    // Idempotency check
    if (params.idempotencyKey !== undefined) {
      if (typeof params.idempotencyKey !== "string" || params.idempotencyKey.trim() === "") {
        throw new SalesInputValidationError("idempotencyKey", "Must be a non-empty string.");
      }
      const ik = params.idempotencyKey.trim();
      const payloadHash = params.payloadHash ?? computePayloadHash(params.transaction);
      const ikey = this.idempotencyKey(businessId, IDEMPOTENCY_OPERATIONS.CANCEL, ik);
      const existing = this.idempotencyRecords.get(ikey);

      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new IdempotencyPayloadMismatchError(ik);
        }
        return clonePersistedTransaction(existing.transaction);
      }
    }

    const key = this.storageKey(businessId, transactionId);
    const stored = this.transactions.get(key);

    if (!stored) {
      for (const record of this.transactions.values()) {
        if (record.id === transactionId && record.businessId !== businessId) {
          throw new UnauthorizedBusinessError(businessId, record.businessId);
        }
      }
      throw new TransactionNotFoundError(transactionId, businessId);
    }

    if (stored.businessId !== businessId) {
      throw new UnauthorizedBusinessError(businessId, stored.businessId);
    }

    if (stored.version !== expectedVersion) {
      throw new StaleVersionError(transactionId, expectedVersion, stored.version);
    }

    if (stored.status === "draft") {
      throw new InvalidTransactionStateError(
        transactionId,
        "Cannot cancel a draft transaction. Only completed transactions can be cancelled.",
      );
    }

    if (stored.status === "cancelled") {
      throw new InvalidTransactionStateError(
        transactionId,
        "Transaction is already cancelled.",
      );
    }

    if (stored.status !== "completed") {
      throw new InvalidTransactionStateError(
        transactionId,
        `Cannot cancel transaction in '${stored.status}' status.`,
      );
    }

    if (params.transaction.status !== "cancelled") {
      throw new InvalidTransactionStateError(
        transactionId,
        `Expected cancelled transaction status, received '${params.transaction.status}'.`,
      );
    }

    assertImmutableIdentity(stored, params.transaction);
    assertFinancialIntegrity(stored, params.transaction);

    // Original completed attribution must be preserved
    if (
      params.transaction.completedByUserId !== stored.completedByUserId ||
      params.transaction.completedAt !== stored.completedAt
    ) {
      throw new FinancialIntegrityViolationError(
        transactionId,
        "Original completion attribution must be preserved when cancelling a completed sale.",
      );
    }

    const updated: PersistedSaleTransaction = {
      ...params.transaction,
      version: stored.version + 1,
      updatedAt: this.clock(),
    };

    const storedCopy = clonePersistedTransaction(updated);
    this.transactions.set(key, storedCopy);

    if (params.idempotencyKey !== undefined) {
      const ik = params.idempotencyKey.trim();
      const payloadHash = params.payloadHash ?? computePayloadHash(params.transaction);
      const ikey = this.idempotencyKey(businessId, IDEMPOTENCY_OPERATIONS.CANCEL, ik);
      this.idempotencyRecords.set(ikey, { payloadHash, transaction: storedCopy });
    }

    return clonePersistedTransaction(storedCopy);
  }
}
