/**
 * FundFlox Sales Repository Contracts and Persistence Models
 *
 * Defines the storage-independent sales repository abstraction, persisted transaction
 * entity, and operation parameter structures.
 */

import type {
  SaleTransaction,
  SaleTransactionStatus,
  SaleLine,
} from "./transactions";

/**
 * Persisted transaction entity extending domain SaleTransaction with optimistic
 * concurrency versioning and audit timestamps.
 */
export interface PersistedSaleTransaction extends SaleTransaction {
  /**
   * Monotonically increasing version counter for optimistic concurrency control.
   * Starts at 1 on creation; increments strictly by 1 on each successful state mutation.
   */
  readonly version: number;

  /**
   * Strict ISO 8601 UTC timestamp tracking the last successful persistence mutation.
   */
  readonly updatedAt: string;
}

/**
 * Input for creating a new draft sale transaction without requiring
 * the caller to supply an authoritative saleNumber.
 */
export interface CreateDraftSaleInput {
  readonly id: string;
  readonly businessId: string;
  readonly createdByUserId: string;
  readonly createdAt: string;
  readonly initialLines?: readonly SaleLine[];
  readonly notes?: string;
}

/**
 * Canonical set of sales operations that support idempotency.
 */
export const IDEMPOTENCY_OPERATIONS = {
  CREATE_DRAFT: "createDraft",
  COMPLETE: "complete",
  CANCEL: "cancel",
} as const;

export type IdempotencyOperation =
  (typeof IDEMPOTENCY_OPERATIONS)[keyof typeof IDEMPOTENCY_OPERATIONS];

/**
 * Parameters for looking up an existing idempotency record.
 */
export interface IdempotencyLookupParams {
  readonly businessId: string;
  readonly operation: IdempotencyOperation;
  readonly key: string;
}

/**
 * Persisted idempotency record binding a canonical payload hash to its resulting transaction.
 */
export interface PersistedIdempotencyRecord {
  readonly payloadHash: string;
  readonly transaction: PersistedSaleTransaction;
}

/**
 * Repository parameters for creating a draft transaction.
 */
export interface CreateDraftSaleRepositoryParams {
  readonly draft: CreateDraftSaleInput;
  readonly idempotencyKey?: string;
  readonly payloadHash?: string;
}

/**
 * Repository parameters for updating an existing draft transaction.
 */
export interface UpdateDraftSaleRepositoryParams {
  readonly transaction: SaleTransaction;
  readonly expectedVersion: number;
}

/**
 * Repository parameters for completing an existing draft transaction.
 */
export interface CompleteSaleRepositoryParams {
  readonly transaction: SaleTransaction;
  readonly expectedVersion: number;
  readonly idempotencyKey?: string;
  readonly payloadHash?: string;
}

/**
 * Repository parameters for cancelling a completed or draft transaction.
 */
export interface CancelSaleRepositoryParams {
  readonly transaction: SaleTransaction;
  readonly expectedVersion: number;
  readonly idempotencyKey?: string;
  readonly payloadHash?: string;
}

/**
 * Repository parameters for listing transactions scoped to a business partition.
 */
export interface ListSalesRepositoryParams {
  readonly businessId: string;
  readonly status?: SaleTransactionStatus;
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly limit?: number;
  readonly offset?: number;
}

/**
 * Storage-neutral repository contract for sales transaction persistence.
 * Implementations are responsible for tenant partitioning, atomic sale number generation,
 * optimistic concurrency validation, and financial integrity enforcement.
 */
export interface SalesRepository {
  /**
   * Allocates an authoritative sequential sale number per business,
   * initializes the draft transaction, and persists version 1.
   */
  createDraft(params: CreateDraftSaleRepositoryParams): Promise<PersistedSaleTransaction>;

  /**
   * Retrieves a single persisted transaction by ID scoped strictly to the given business partition.
   * Returns null if not found.
   */
  getById(businessId: string, transactionId: string): Promise<PersistedSaleTransaction | null>;

  /**
   * Lists persisted transactions scoped to a business partition with optional filtering and pagination.
   */
  list(params: ListSalesRepositoryParams): Promise<PersistedSaleTransaction[]>;

  /**
   * Updates an existing draft transaction.
   * Validates expectedVersion, increments version by 1, and verifies identity preservation.
   */
  updateDraft(params: UpdateDraftSaleRepositoryParams): Promise<PersistedSaleTransaction>;

  /**
   * Persists a completed transaction.
   * Validates expectedVersion, increments version by 1, and verifies financial integrity
   * against the stored draft.
   */
  complete(params: CompleteSaleRepositoryParams): Promise<PersistedSaleTransaction>;

  /**
   * Persists a cancelled transaction.
   * Validates expectedVersion, increments version by 1, and verifies that financial records
   * and prior completion attribution are preserved.
   */
  cancel(params: CancelSaleRepositoryParams): Promise<PersistedSaleTransaction>;

  /**
   * Retrieves an existing idempotency record by business partition, operation name, and key.
   * Returns null if no record exists for this key.
   */
  getIdempotencyRecord(params: IdempotencyLookupParams): Promise<PersistedIdempotencyRecord | null>;
}
