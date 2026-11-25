/**
 * FundFlox In-Memory Sales Repository Adapter
 *
 * Implements the SalesRepository interface in-memory with optimistic concurrency control,
 * deterministic SHA-256 idempotency, per-business sequential sale numbering,
 * strict financial integrity verification, testable clock boundary, and deep immutability.
 */

import { createHash } from "node:crypto";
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
} from "../transactions";
import type {
  SalesRepository,
  PersistedSaleTransaction,
  CreateDraftSaleRepositoryParams,
  UpdateDraftSaleRepositoryParams,
  CompleteSaleRepositoryParams,
  CancelSaleRepositoryParams,
  ListSalesRepositoryParams,
} from "../repository";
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

/**
 * Clock provider function for repository audit timestamps.
 */
export type ClockFunction = () => string;

/**
 * Hardened canonical JSON serialization supporting ONLY:
 * - null
 * - boolean
 * - string
 * - finite numbers (with -0 normalized to '0')
 * - plain objects (with lexicographically sorted keys)
 * - arrays (preserving order)
 *
 * Explicitly rejects:
 * - undefined (at root, in arrays, or nested in objects)
 * - NaN, Infinity, -Infinity
 * - BigInt
 * - Date instances
 * - Circular references
 * - Non-plain objects (Map, Set, RegExp, functions, symbols, class instances)
 */
export function canonicalizeJson(value: unknown, activeAncestors = new Set<object>()): string {
  if (value === null) {
    return "null";
  }

  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  if (typeof value === "string") {
    return JSON.stringify(value);
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new SalesInputValidationError(
        "payload",
        `Non-finite number '${value}' is not supported in canonical payload.`,
      );
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }

  if (typeof value === "undefined") {
    throw new SalesInputValidationError("payload", "undefined is not supported in canonical payload.");
  }

  if (typeof value === "bigint") {
    throw new SalesInputValidationError("payload", "BigInt values are not supported in canonical payload.");
  }

  if (typeof value === "symbol" || typeof value === "function") {
    throw new SalesInputValidationError(
      "payload",
      `${typeof value} is not supported in canonical payload.`,
    );
  }

  if (typeof value === "object") {
    if (activeAncestors.has(value)) {
      throw new SalesInputValidationError("payload", "Circular reference detected in canonical payload.");
    }
    activeAncestors.add(value);

    try {
      if (value instanceof Date || Object.prototype.toString.call(value) === "[object Date]") {
        throw new SalesInputValidationError(
          "payload",
          "Date instances are not supported; use ISO 8601 strings.",
        );
      }

      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          if (!Object.prototype.hasOwnProperty.call(value, i)) {
            throw new SalesInputValidationError(
              "payload",
              "Sparse arrays are not supported in canonical payload.",
            );
          }
        }
        const items = value.map((item) => canonicalizeJson(item, activeAncestors));
        return `[${items.join(",")}]`;
      }

      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) {
        throw new SalesInputValidationError(
          "payload",
          `Non-plain object '${value.constructor?.name ?? "unknown"}' is not supported in canonical payload.`,
        );
      }

      const sortedKeys = Object.keys(value).sort();
      const entries = sortedKeys.map(
        (key) => `${JSON.stringify(key)}:${canonicalizeJson((value as Record<string, unknown>)[key], activeAncestors)}`,
      );
      return `{${entries.join(",")}}`;
    } finally {
      activeAncestors.delete(value);
    }
  }

  throw new SalesInputValidationError("payload", `Unsupported value type '${typeof value}'.`);
}

/**
 * Computes deterministic SHA-256 hash of a canonicalized payload directly without silent value stripping.
 */
export function computePayloadHash(payload: unknown): string {
  const canonical = canonicalizeJson(payload);
  return createHash("sha256").update(canonical).digest("hex");
}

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
    if (iLine.subtotalKobo !== sLine.subtotalKobo) {
      throw new FinancialIntegrityViolationError(
        incoming.id,
        `Line '${sLine.id}' subtotal mismatch: expected ${sLine.subtotalKobo}, received ${iLine.subtotalKobo}.`,
      );
    }
    if (iLine.discountKobo !== sLine.discountKobo) {
      throw new FinancialIntegrityViolationError(
        incoming.id,
        `Line '${sLine.id}' discount mismatch: expected ${sLine.discountKobo}, received ${iLine.discountKobo}.`,
      );
    }
    if (iLine.lineTotalKobo !== sLine.lineTotalKobo) {
      throw new FinancialIntegrityViolationError(
        incoming.id,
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
        incoming.id,
        `Line '${sLine.id}' itemSnapshot data mismatch.`,
      );
    }

    const sDisc = sLine.discountApplied;
    const iDisc = iLine.discountApplied;
    if ((sDisc && !iDisc) || (!sDisc && iDisc)) {
      throw new FinancialIntegrityViolationError(
        incoming.id,
        `Line '${sLine.id}' discount presence mismatch.`,
      );
    }

    if (sDisc && iDisc) {
      if (sDisc.source !== iDisc.source) {
        throw new FinancialIntegrityViolationError(
          incoming.id,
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
            incoming.id,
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
            incoming.id,
            `Line '${sLine.id}' manual discount details mismatch.`,
          );
        }
      }
    }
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

  private idempotencyKey(businessId: string, operation: string, key: string): string {
    return JSON.stringify([businessId, operation, key]);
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
      const payloadHash = computePayloadHash(params.draft);
      const ikey = this.idempotencyKey(businessId, "createDraft", ik);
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
      const payloadHash = computePayloadHash(params.draft);
      const ikey = this.idempotencyKey(businessId, "createDraft", ik);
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
      const payloadHash = computePayloadHash(params.transaction);
      const ikey = this.idempotencyKey(businessId, "complete", ik);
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
      const payloadHash = computePayloadHash(params.transaction);
      const ikey = this.idempotencyKey(businessId, "complete", ik);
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
      const payloadHash = computePayloadHash(params.transaction);
      const ikey = this.idempotencyKey(businessId, "cancel", ik);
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
      const payloadHash = computePayloadHash(params.transaction);
      const ikey = this.idempotencyKey(businessId, "cancel", ik);
      this.idempotencyRecords.set(ikey, { payloadHash, transaction: storedCopy });
    }

    return clonePersistedTransaction(storedCopy);
  }
}
