/**
 * FundFlox Sales Typed Error Hierarchy
 *
 * Provides distinct, typed errors for persistence, validation, concurrency,
 * financial integrity, and business isolation across repository and service layers.
 */

export abstract class SalesError extends Error {
  abstract readonly code: string;

  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Thrown when repository input parameters fail structural or boundary validation
 * (e.g. invalid pagination limit/offset, malformed dates, empty businessId, etc.).
 */
export class SalesInputValidationError extends SalesError {
  readonly code = "INVALID_INPUT";

  constructor(
    public readonly field: string,
    message: string,
  ) {
    super(`Invalid input for '${field}': ${message}`);
  }
}

/**
 * Thrown when a lifecycle transition attempts to alter stored lines, snapshots,
 * quantities, prices, discounts, or financial totals.
 */
export class FinancialIntegrityViolationError extends SalesError {
  readonly code = "FINANCIAL_INTEGRITY_VIOLATION";

  constructor(
    public readonly transactionId: string,
    message: string,
  ) {
    super(`Financial integrity violation on transaction '${transactionId}': ${message}`);
  }
}

/**
 * Thrown when a requested transaction is not found for the specified business partition.
 */
export class TransactionNotFoundError extends SalesError {
  readonly code = "TRANSACTION_NOT_FOUND";

  constructor(
    public readonly transactionId: string,
    public readonly businessId: string,
  ) {
    super(`Transaction '${transactionId}' was not found for business '${businessId}'.`);
  }
}

/**
 * Thrown when attempting to create a transaction that already exists.
 */
export class DuplicateTransactionError extends SalesError {
  readonly code = "DUPLICATE_TRANSACTION";

  constructor(
    public readonly transactionId: string,
    public readonly businessId: string,
  ) {
    super(`Transaction '${transactionId}' already exists for business '${businessId}'.`);
  }
}

/**
 * Thrown when an update, completion, or cancellation detects a concurrent modification version mismatch.
 */
export class StaleVersionError extends SalesError {
  readonly code = "STALE_VERSION";

  constructor(
    public readonly transactionId: string,
    public readonly expectedVersion: number,
    public readonly actualVersion: number,
  ) {
    super(
      `Transaction '${transactionId}' version conflict: expected version ${expectedVersion}, but found version ${actualVersion}.`,
    );
  }
}

/**
 * Thrown when an update or transition attempts to mutate immutable transaction identity
 * (e.g. id, businessId, saleNumber, createdAt, createdByUserId).
 */
export class ImmutableIdentityViolationError extends SalesError {
  readonly code = "IMMUTABLE_IDENTITY_VIOLATION";

  constructor(
    public readonly field: string,
    public readonly originalValue: unknown,
    public readonly attemptedValue: unknown,
  ) {
    super(
      `Immutable identity violation on field '${field}': attempted to change from '${String(originalValue)}' to '${String(attemptedValue)}'.`,
    );
  }
}

/**
 * Thrown when an idempotency key is reused with a different canonical payload.
 */
export class IdempotencyPayloadMismatchError extends SalesError {
  readonly code = "IDEMPOTENCY_PAYLOAD_MISMATCH";

  constructor(public readonly idempotencyKey: string) {
    super(`Idempotency key '${idempotencyKey}' was reused with a different payload.`);
  }
}

/**
 * Thrown when an operation is invalid for the transaction's current lifecycle status.
 */
export class InvalidTransactionStateError extends SalesError {
  readonly code = "INVALID_TRANSACTION_STATE";

  constructor(
    public readonly transactionId: string,
    message: string,
  ) {
    super(`Invalid state for transaction '${transactionId}': ${message}`);
  }
}

/**
 * Thrown when a completion is attempted on a draft that has no sale lines.
 * Completion requires at least one line so totals and financial history are non-vacuous.
 */
export class EmptyDraftCompletionError extends SalesError {
  readonly code = "EMPTY_DRAFT_COMPLETION";

  constructor(public readonly transactionId: string) {
    super(
      `Transaction '${transactionId}' cannot be completed: completed sale requires at least one sale line.`,
    );
  }
}

/**
 * Thrown when an operation attempts to access or mutate a transaction belonging to another business.
 */
export class UnauthorizedBusinessError extends SalesError {
  readonly code = "UNAUTHORIZED_BUSINESS";

  constructor(
    public readonly expectedBusinessId: string,
    public readonly actualBusinessId: string,
  ) {
    super(
      `Business partition mismatch: operation target '${expectedBusinessId}' does not match entity business '${actualBusinessId}'.`,
    );
  }
}

/**
 * Thrown when an authenticated user lacks the required operational permission
 * to perform a specific sales workflow (e.g. canCreateDraft, canCompleteSale, etc.).
 */
export class UnauthorizedActorError extends SalesError {
  readonly code = "UNAUTHORIZED_ACTOR";

  constructor(
    public readonly userId: string,
    public readonly operation: string,
    public readonly requiredPermission: string,
  ) {
    super(
      `User '${userId}' is not authorized to perform '${operation}': missing '${requiredPermission}' permission.`,
    );
  }
}
