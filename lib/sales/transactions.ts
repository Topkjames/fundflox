/**
 * FundFlox Sales Transaction Foundation
 *
 * Implements sales transaction composition, line items, historical discount
 * snapshots, draft cart management, immutable completion, auditable cancellation,
 * and comprehensive invariant validation.
 *
 * All monetary amounts are stored in integer kobo.
 * All arithmetic reuses verified primitives from lib/finance/sales.ts and
 * lib/finance/discountRules.ts without duplication.
 */

import {
  DiscountPermissions,
  DiscountRule,
  DiscountRuleScope,
  isQuantityInRange,
  authorizeRuleSelection,
  authorizeManualDiscount,
} from "../finance/discountRules";
import {
  calculateFinalSaleTotal,
  DiscountInput,
  DiscountType,
} from "../finance/sales";
import { SaleLineSnapshot, snapshotToSaleLineContext } from "../catalogue/catalog";

/**
 * Transaction lifecycle status:
 * - draft: Active composition in cart/terminal; lines may be added or removed.
 * - completed: Finalized, immutable sale with verified arithmetic and attribution.
 * - cancelled: Voided completed transaction; preserves all original data and financial history.
 */
export type SaleTransactionStatus = "draft" | "completed" | "cancelled";

/**
 * Historical snapshot of a discount applied to a sale line.
 * Fully captures configured parameters, actual deductions, and employee attribution.
 */
export type SaleLineDiscountSnapshot =
  | {
      readonly source: "rule";
      readonly ruleId: string;
      readonly ruleName: string;
      readonly scope: DiscountRuleScope;
      readonly discountType: DiscountType;
      /** Configured basis points or fixed discount amount in integer kobo */
      readonly configuredValue: number;
      /** Actual integer kobo deducted from the line subtotal */
      readonly discountKobo: number;
      /** Employee responsible for applying the discount */
      readonly appliedByUserId: string;
      /** ISO 8601 timestamp of discount application */
      readonly appliedAt: string;
      /** Whether the discount was authorized through an employee quantity-range override */
      readonly isQuantityOverride: boolean;
    }
  | {
      readonly source: "manual";
      readonly discountType: DiscountType;
      /** Entered basis points or fixed discount amount in integer kobo */
      readonly enteredValue: number;
      /** Actual integer kobo deducted from the line subtotal */
      readonly discountKobo: number;
      /** Mandatory explanation for manual discount */
      readonly reason: string;
      /** Employee responsible for applying the manual discount */
      readonly appliedByUserId: string;
      /** ISO 8601 timestamp of discount application */
      readonly appliedAt: string;
    };

/**
 * Immutable sale line item combining the historical catalogue snapshot with applied discount data.
 */
export interface SaleLine {
  /** Unique line item identifier within the sale */
  readonly id: string;

  /** Historical catalogue snapshot with businessId captured at line creation */
  readonly itemSnapshot: SaleLineSnapshot;

  /**
   * Line subtotal in integer kobo.
   * Guaranteed to equal itemSnapshot.subtotalKobo.
   */
  readonly subtotalKobo: number;

  /** Historical snapshot of the applied discount, if any */
  readonly discountApplied?: SaleLineDiscountSnapshot;

  /**
   * Exact integer kobo deducted from subtotal.
   * Guaranteed to equal discountApplied ? discountApplied.discountKobo : 0.
   */
  readonly discountKobo: number;

  /**
   * Final line total after discount:
   * lineTotalKobo = calculateFinalSaleTotal(subtotalKobo, discountKobo)
   */
  readonly lineTotalKobo: number;
}

/**
 * Complete sales transaction header and composition.
 */
export interface SaleTransaction {
  /** Unique transaction identifier (e.g. UUID) supplied by caller/service */
  readonly id: string;

  /** Multi-tenant business boundary */
  readonly businessId: string;

  /** Business-facing reference / receipt number supplied by caller/service */
  readonly saleNumber: string;

  /** Current lifecycle status */
  readonly status: SaleTransactionStatus;

  /** Line items belonging to this sale (must have >= 1 line when completed or cancelled) */
  readonly lines: readonly SaleLine[];

  /** Sum of all line subtotals in integer kobo */
  readonly subtotalKobo: number;

  /** Sum of all line discounts in integer kobo */
  readonly discountTotalKobo: number;

  /**
   * Final sale total in integer kobo:
   * totalKobo = calculateFinalSaleTotal(subtotalKobo, discountTotalKobo)
   * Guaranteed to equal the sum of all lineTotalKobo.
   */
  readonly totalKobo: number;

  /** Attribution: Employee / User who created the transaction */
  readonly createdByUserId: string;

  /** ISO 8601 timestamp of creation */
  readonly createdAt: string;

  /** Attribution: Employee / User who finalized/completed the sale */
  readonly completedByUserId?: string;

  /** ISO 8601 timestamp of completion */
  readonly completedAt?: string;

  /** Attribution: Employee / User who cancelled the sale (if status is cancelled) */
  readonly cancelledByUserId?: string;

  /** ISO 8601 timestamp of cancellation (if status is cancelled) */
  readonly cancelledAt?: string;

  /** Mandatory explanation for cancellation (if status is cancelled) */
  readonly cancellationReason?: string;

  /** Optional customer or cashier notes */
  readonly notes?: string;
}

/**
 * Parameters for discount selection during line creation.
 */
export type LineDiscountSelection =
  | {
      readonly type: "rule";
      readonly ruleId: string;
      readonly permissions: DiscountPermissions;
      readonly appliedByUserId: string;
      readonly appliedAt: string;
    }
  | {
      readonly type: "manual";
      readonly discount: DiscountInput;
      readonly reason: string;
      readonly permissions: DiscountPermissions;
      readonly appliedByUserId: string;
      readonly appliedAt: string;
    };

/**
 * Parameters for creating an immutable sale line.
 */
export interface CreateSaleLineParams {
  readonly id: string;
  readonly snapshot: SaleLineSnapshot;
  readonly discountSelection?: LineDiscountSelection;
  readonly trustedRules?: readonly DiscountRule[];
}

/**
 * Parameters for initializing a draft sale.
 */
export interface CreateDraftSaleParams {
  readonly id: string;
  readonly businessId: string;
  readonly saleNumber: string;
  readonly createdByUserId: string;
  readonly createdAt: string;
  readonly initialLines?: readonly SaleLine[];
  readonly notes?: string;
}

/**
 * Parameters for completing an existing draft sale.
 */
export interface CompleteSaleParams {
  readonly completedByUserId: string;
  readonly completedAt: string;
}

/**
 * Parameters for creating and completing a sale atomically in-memory.
 */
export interface CreateCompletedSaleParams {
  readonly id: string;
  readonly businessId: string;
  readonly saleNumber: string;
  readonly lines: readonly SaleLine[];
  readonly createdByUserId: string;
  readonly createdAt: string;
  readonly completedByUserId: string;
  readonly completedAt: string;
  readonly notes?: string;
}

/**
 * Parameters for cancelling a completed sale.
 */
export interface CancelSaleParams {
  readonly cancelledByUserId: string;
  readonly cancelledAt: string;
  readonly cancellationReason: string;
}

/**
 * Checks whether a Gregorian year is a leap year.
 */
function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
}

/**
 * Returns the maximum days in a given calendar month for a Gregorian year.
 */
function getDaysInMonth(year: number, month: number): number {
  switch (month) {
    case 1:
    case 3:
    case 5:
    case 7:
    case 8:
    case 10:
    case 12:
      return 31;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    case 2:
      return isLeapYear(year) ? 29 : 28;
    default:
      return 0;
  }
}

/**
 * Strict ISO 8601 timestamp regex (supports UTC 'Z' or offset like '+01:00').
 */
const ISO_8601_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Validates that a string is a strict ISO 8601 calendar timestamp without silent rollover.
 */
export function validateIsoTimestamp(timestamp: string, fieldName: string): void {
  if (typeof timestamp !== "string") {
    throw new Error(`${fieldName} must be a valid ISO 8601 timestamp string.`);
  }

  const match = ISO_8601_REGEX.exec(timestamp);
  if (!match) {
    throw new Error(`${fieldName} must be a valid ISO 8601 timestamp string.`);
  }

  const [, yearStr, monthStr, dayStr, hourStr, minuteStr, secondStr] = match;
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  const second = Number(secondStr);

  if (month < 1 || month > 12) {
    throw new Error(`${fieldName} must be a valid calendar timestamp.`);
  }

  const maxDays = getDaysInMonth(year, month);
  if (day < 1 || day > maxDays) {
    throw new Error(`${fieldName} must be a valid calendar timestamp.`);
  }

  if (hour > 23 || minute > 59 || second > 59) {
    throw new Error(`${fieldName} must be a valid calendar timestamp.`);
  }

  const parsed = Date.parse(timestamp);
  if (Number.isNaN(parsed)) {
    throw new Error(`${fieldName} must be a valid calendar timestamp.`);
  }
}

/**
 * Validates that a string is defined and non-empty after trimming.
 */
function requireNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${fieldName} must be a non-empty string.`);
  }
  return value.trim();
}

/**
 * Recursively freezes an object and its nested properties.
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
 * Safely clones a catalogue snapshot so internal transaction data is independent.
 */
function cloneSnapshot(snapshot: SaleLineSnapshot): SaleLineSnapshot {
  return {
    businessId: snapshot.businessId,
    catalogItemId: snapshot.catalogItemId,
    catalogItemName: snapshot.catalogItemName,
    itemType: snapshot.itemType,
    variantId: snapshot.variantId,
    variantName: snapshot.variantName,
    categoryId: snapshot.categoryId,
    categoryName: snapshot.categoryName,
    unitPriceKobo: snapshot.unitPriceKobo,
    quantityUnits: snapshot.quantityUnits,
    allowFractionalQuantity: snapshot.allowFractionalQuantity,
    subtotalKobo: snapshot.subtotalKobo,
  };
}

/**
 * Safely clones a discount snapshot.
 */
function cloneDiscountSnapshot(
  discount: SaleLineDiscountSnapshot | undefined,
): SaleLineDiscountSnapshot | undefined {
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
 * Safely clones a sale line.
 */
function cloneSaleLine(line: SaleLine): SaleLine {
  return {
    id: line.id,
    itemSnapshot: cloneSnapshot(line.itemSnapshot),
    subtotalKobo: line.subtotalKobo,
    discountApplied: cloneDiscountSnapshot(line.discountApplied),
    discountKobo: line.discountKobo,
    lineTotalKobo: line.lineTotalKobo,
  };
}

/**
 * Creates an immutable sale line item, validating discounts against trusted rules and permissions.
 */
export function createSaleLine(params: CreateSaleLineParams): SaleLine {
  const lineId = requireNonEmptyString(params.id, "Line id");

  if (!params.snapshot || typeof params.snapshot !== "object") {
    throw new Error("Sale line requires a valid itemSnapshot.");
  }

  requireNonEmptyString(params.snapshot.businessId, "Snapshot businessId");
  requireNonEmptyString(params.snapshot.catalogItemId, "Snapshot catalogItemId");

  if (
    !Number.isSafeInteger(params.snapshot.subtotalKobo) ||
    params.snapshot.subtotalKobo < 0
  ) {
    throw new Error("Snapshot subtotalKobo must be a non-negative safe integer.");
  }

  let discountApplied: SaleLineDiscountSnapshot | undefined = undefined;
  let discountKobo = 0;

  if (params.discountSelection) {
    const selection = params.discountSelection;
    const appliedByUserId = requireNonEmptyString(
      selection.appliedByUserId,
      "Discount appliedByUserId",
    );
    validateIsoTimestamp(selection.appliedAt, "Discount appliedAt");

    const lineContext = snapshotToSaleLineContext(params.snapshot);

    if (selection.type === "rule") {
      if (!params.trustedRules || params.trustedRules.length === 0) {
        throw new Error("Trusted discount rules collection is required to apply rule discounts.");
      }

      const matchingRules = params.trustedRules.filter((r) => r.id === selection.ruleId);
      if (matchingRules.length === 0) {
        throw new Error(`Discount rule with id '${selection.ruleId}' not found in trusted rule set.`);
      }
      if (matchingRules.length > 1) {
        throw new Error(
          `Ambiguous discount rule resolution: multiple rules found with id '${selection.ruleId}'.`,
        );
      }

      const rule = matchingRules[0];

      if (!rule.enabled) {
        throw new Error("Cannot apply a disabled discount rule.");
      }

      const matchesQuantity = isQuantityInRange(rule, lineContext.quantityUnits);

      // authorizeRuleSelection will verify permissions, scope, subtotal, and quantity override bounds
      discountKobo = authorizeRuleSelection(rule, lineContext, selection.permissions);

      const configuredValue =
        rule.discount.type === "percentage"
          ? rule.discount.basisPoints
          : rule.discount.amountKobo;

      discountApplied = {
        source: "rule",
        ruleId: rule.id,
        ruleName: rule.name,
        scope: { ...rule.scope },
        discountType: rule.discount.type,
        configuredValue,
        discountKobo,
        appliedByUserId,
        appliedAt: selection.appliedAt,
        isQuantityOverride: !matchesQuantity,
      };
    } else if (selection.type === "manual") {
      const reason = requireNonEmptyString(selection.reason, "Manual discount reason");

      discountKobo = authorizeManualDiscount(
        selection.discount,
        params.snapshot.subtotalKobo,
        selection.permissions,
      );

      const enteredValue =
        selection.discount.type === "percentage"
          ? selection.discount.basisPoints
          : selection.discount.amountKobo;

      discountApplied = {
        source: "manual",
        discountType: selection.discount.type,
        enteredValue,
        discountKobo,
        reason,
        appliedByUserId,
        appliedAt: selection.appliedAt,
      };
    }
  }

  const lineTotalKobo = calculateFinalSaleTotal(params.snapshot.subtotalKobo, discountKobo);

  const line: SaleLine = {
    id: lineId,
    itemSnapshot: cloneSnapshot(params.snapshot),
    subtotalKobo: params.snapshot.subtotalKobo,
    discountApplied,
    discountKobo,
    lineTotalKobo,
  };

  return deepFreeze(line);
}

/**
 * Initializes a new draft sale transaction.
 */
export function createDraftSale(params: CreateDraftSaleParams): SaleTransaction {
  const id = requireNonEmptyString(params.id, "Sale id");
  const businessId = requireNonEmptyString(params.businessId, "Sale businessId");
  const saleNumber = requireNonEmptyString(params.saleNumber, "Sale saleNumber");
  const createdByUserId = requireNonEmptyString(params.createdByUserId, "Sale createdByUserId");
  validateIsoTimestamp(params.createdAt, "Sale createdAt");

  const lines: SaleLine[] = [];

  if (params.initialLines && params.initialLines.length > 0) {
    const seenLineIds = new Set<string>();
    for (const line of params.initialLines) {
      if (line.itemSnapshot.businessId !== businessId) {
        throw new Error("Sale line businessId does not match transaction businessId.");
      }
      if (seenLineIds.has(line.id)) {
        throw new Error(`Duplicate line id '${line.id}' in initial lines.`);
      }
      seenLineIds.add(line.id);
      lines.push(cloneSaleLine(line));
    }
  }

  const subtotalKobo = lines.reduce((sum, l) => sum + l.subtotalKobo, 0);
  const discountTotalKobo = lines.reduce((sum, l) => sum + l.discountKobo, 0);
  const totalKobo = calculateFinalSaleTotal(subtotalKobo, discountTotalKobo);

  const draft: SaleTransaction = {
    id,
    businessId,
    saleNumber,
    status: "draft",
    lines,
    subtotalKobo,
    discountTotalKobo,
    totalKobo,
    createdByUserId,
    createdAt: params.createdAt,
    notes: params.notes,
  };

  return deepFreeze(draft);
}

/**
 * Adds a line to an existing draft sale, returning a new deeply immutable draft transaction.
 */
export function addLineToSale(
  sale: SaleTransaction,
  line: SaleLine,
): SaleTransaction {
  if (sale.status !== "draft") {
    throw new Error(`Cannot add lines to a sale in '${sale.status}' status.`);
  }

  if (line.itemSnapshot.businessId !== sale.businessId) {
    throw new Error("Sale line businessId does not match transaction businessId.");
  }

  if (sale.lines.some((l) => l.id === line.id)) {
    throw new Error(`Line with id '${line.id}' already exists in this sale.`);
  }

  const lines = [...sale.lines.map(cloneSaleLine), cloneSaleLine(line)];
  const subtotalKobo = lines.reduce((sum, l) => sum + l.subtotalKobo, 0);
  const discountTotalKobo = lines.reduce((sum, l) => sum + l.discountKobo, 0);
  const totalKobo = calculateFinalSaleTotal(subtotalKobo, discountTotalKobo);

  const updated: SaleTransaction = {
    ...sale,
    lines,
    subtotalKobo,
    discountTotalKobo,
    totalKobo,
  };

  return deepFreeze(updated);
}

/**
 * Removes a line from an existing draft sale by line id, returning a new immutable draft transaction.
 */
export function removeLineFromSale(
  sale: SaleTransaction,
  lineId: string,
): SaleTransaction {
  if (sale.status !== "draft") {
    throw new Error(`Cannot remove lines from a sale in '${sale.status}' status.`);
  }

  const targetId = requireNonEmptyString(lineId, "Line id");
  const exists = sale.lines.some((l) => l.id === targetId);
  if (!exists) {
    throw new Error(`Line with id '${targetId}' not found in this sale.`);
  }

  const lines = sale.lines.filter((l) => l.id !== targetId).map(cloneSaleLine);
  const subtotalKobo = lines.reduce((sum, l) => sum + l.subtotalKobo, 0);
  const discountTotalKobo = lines.reduce((sum, l) => sum + l.discountKobo, 0);
  const totalKobo = calculateFinalSaleTotal(subtotalKobo, discountTotalKobo);

  const updated: SaleTransaction = {
    ...sale,
    lines,
    subtotalKobo,
    discountTotalKobo,
    totalKobo,
  };

  return deepFreeze(updated);
}

/**
 * Replaces the optional notes on an existing draft sale, leaving lines, totals and
 * immutable attribution untouched.
 */
export function updateSaleNotes(
  sale: SaleTransaction,
  notes?: string,
): SaleTransaction {
  if (sale.status !== "draft") {
    throw new Error(`Cannot update notes on a sale in '${sale.status}' status.`);
  }

  if (notes !== undefined && typeof notes !== "string") {
    throw new Error("Sale notes must be a string when provided.");
  }

  const updated: SaleTransaction = {
    ...sale,
    notes,
  };

  return deepFreeze(updated);
}

/**
 * Completes an existing draft sale, transitioning it to immutable 'completed' status.
 */
export function completeSale(
  sale: SaleTransaction,
  params: CompleteSaleParams,
): SaleTransaction {
  if (sale.status !== "draft") {
    throw new Error(`Cannot complete a sale in '${sale.status}' status.`);
  }

  if (!params || typeof params !== "object") {
    throw new Error("Complete sale requires completion parameters.");
  }

  const completedByUserId = requireNonEmptyString(
    params.completedByUserId,
    "completedByUserId",
  );
  validateIsoTimestamp(params.completedAt, "completedAt");

  const completedTime = Date.parse(params.completedAt);
  const createdTime = Date.parse(sale.createdAt);

  if (completedTime < createdTime) {
    throw new Error("completedAt must not be earlier than createdAt.");
  }

  if (sale.lines.length === 0) {
    throw new Error("Completed sale requires at least one sale line.");
  }

  const completed: SaleTransaction = {
    id: sale.id,
    businessId: sale.businessId,
    saleNumber: sale.saleNumber,
    status: "completed",
    lines: sale.lines.map(cloneSaleLine),
    subtotalKobo: sale.subtotalKobo,
    discountTotalKobo: sale.discountTotalKobo,
    totalKobo: sale.totalKobo,
    createdByUserId: sale.createdByUserId,
    createdAt: sale.createdAt,
    completedByUserId,
    completedAt: params.completedAt,
    notes: sale.notes,
  };

  validateSaleTransaction(completed);
  return deepFreeze(completed);
}

/**
 * In-memory domain factory to construct, validate, and complete a sale transaction directly.
 * Makes no claims of database-level transactions or persistence write locks.
 */
export function createCompletedSale(
  params: CreateCompletedSaleParams,
): SaleTransaction {
  const id = requireNonEmptyString(params.id, "Sale id");
  const businessId = requireNonEmptyString(params.businessId, "Sale businessId");
  const saleNumber = requireNonEmptyString(params.saleNumber, "Sale saleNumber");
  const createdByUserId = requireNonEmptyString(params.createdByUserId, "Sale createdByUserId");
  const completedByUserId = requireNonEmptyString(params.completedByUserId, "Sale completedByUserId");

  validateIsoTimestamp(params.createdAt, "Sale createdAt");
  validateIsoTimestamp(params.completedAt, "Sale completedAt");

  if (Date.parse(params.completedAt) < Date.parse(params.createdAt)) {
    throw new Error("completedAt must not be earlier than createdAt.");
  }

  if (!params.lines || params.lines.length === 0) {
    throw new Error("Completed sale requires at least one sale line.");
  }

  const lines: SaleLine[] = [];
  const seenLineIds = new Set<string>();

  for (const line of params.lines) {
    if (line.itemSnapshot.businessId !== businessId) {
      throw new Error("Sale line businessId does not match transaction businessId.");
    }
    if (seenLineIds.has(line.id)) {
      throw new Error(`Duplicate line id '${line.id}' in sale lines.`);
    }
    seenLineIds.add(line.id);
    lines.push(cloneSaleLine(line));
  }

  const subtotalKobo = lines.reduce((sum, l) => sum + l.subtotalKobo, 0);
  const discountTotalKobo = lines.reduce((sum, l) => sum + l.discountKobo, 0);
  const totalKobo = calculateFinalSaleTotal(subtotalKobo, discountTotalKobo);

  const completed: SaleTransaction = {
    id,
    businessId,
    saleNumber,
    status: "completed",
    lines,
    subtotalKobo,
    discountTotalKobo,
    totalKobo,
    createdByUserId,
    createdAt: params.createdAt,
    completedByUserId,
    completedAt: params.completedAt,
    notes: params.notes,
  };

  validateSaleTransaction(completed);
  return deepFreeze(completed);
}

/**
 * Cancels a completed sale, returning a new deeply immutable transaction in 'cancelled' status
 * while leaving the original completed transaction completely untouched.
 */
export function cancelSale(
  sale: SaleTransaction,
  params: CancelSaleParams,
): SaleTransaction {
  if (sale.status === "draft") {
    throw new Error("Cannot cancel a draft sale.");
  }

  if (sale.status === "cancelled") {
    throw new Error("Sale has already been cancelled.");
  }

  if (!params || typeof params !== "object") {
    throw new Error("Cancel sale requires cancellation parameters.");
  }

  const cancelledByUserId = requireNonEmptyString(
    params.cancelledByUserId,
    "cancelledByUserId",
  );
  const cancellationReason = requireNonEmptyString(
    params.cancellationReason,
    "cancellationReason",
  );
  validateIsoTimestamp(params.cancelledAt, "cancelledAt");

  if (!sale.completedAt) {
    throw new Error("Completed sale must define completedAt before cancellation.");
  }

  const completedTime = Date.parse(sale.completedAt);
  const cancelledTime = Date.parse(params.cancelledAt);

  if (cancelledTime < completedTime) {
    throw new Error("cancelledAt must not be earlier than completedAt.");
  }

  const cancelled: SaleTransaction = {
    id: sale.id,
    businessId: sale.businessId,
    saleNumber: sale.saleNumber,
    status: "cancelled",
    lines: sale.lines.map(cloneSaleLine),
    subtotalKobo: sale.subtotalKobo,
    discountTotalKobo: sale.discountTotalKobo,
    totalKobo: sale.totalKobo,
    createdByUserId: sale.createdByUserId,
    createdAt: sale.createdAt,
    completedByUserId: sale.completedByUserId,
    completedAt: sale.completedAt,
    cancelledByUserId,
    cancelledAt: params.cancelledAt,
    cancellationReason,
    notes: sale.notes,
  };

  validateSaleTransaction(cancelled);
  return deepFreeze(cancelled);
}

/**
 * Validates a sale transaction's deep mathematical invariants, attribution, and lifecycle states.
 */
export function validateSaleTransaction(sale: SaleTransaction): void {
  if (!sale || typeof sale !== "object") {
    throw new Error("Sale transaction must be a valid object.");
  }

  requireNonEmptyString(sale.id, "Sale id");
  requireNonEmptyString(sale.businessId, "Sale businessId");
  requireNonEmptyString(sale.saleNumber, "Sale saleNumber");
  requireNonEmptyString(sale.createdByUserId, "Sale createdByUserId");
  validateIsoTimestamp(sale.createdAt, "Sale createdAt");

  if (sale.status !== "draft" && sale.status !== "completed" && sale.status !== "cancelled") {
    throw new Error(`Invalid sale transaction status '${sale.status}'.`);
  }

  if (!Array.isArray(sale.lines)) {
    throw new Error("Sale lines must be an array.");
  }

  // Lifecycle metadata checks
  if (sale.status === "draft") {
    if (sale.completedByUserId !== undefined || sale.completedAt !== undefined) {
      throw new Error("Draft sale must not define completion metadata.");
    }
    if (
      sale.cancelledByUserId !== undefined ||
      sale.cancelledAt !== undefined ||
      sale.cancellationReason !== undefined
    ) {
      throw new Error("Draft sale must not define cancellation metadata.");
    }
  }

  if (sale.status === "completed") {
    requireNonEmptyString(sale.completedByUserId, "Completed sale completedByUserId");
    validateIsoTimestamp(sale.completedAt ?? "", "Completed sale completedAt");

    if (Date.parse(sale.completedAt!) < Date.parse(sale.createdAt)) {
      throw new Error("completedAt must not be earlier than createdAt.");
    }

    if (
      sale.cancelledByUserId !== undefined ||
      sale.cancelledAt !== undefined ||
      sale.cancellationReason !== undefined
    ) {
      throw new Error("Completed sale must not define cancellation metadata.");
    }

    if (sale.lines.length === 0) {
      throw new Error("Completed sale requires at least one sale line.");
    }
  }

  if (sale.status === "cancelled") {
    requireNonEmptyString(sale.completedByUserId, "Cancelled sale completedByUserId");
    validateIsoTimestamp(sale.completedAt ?? "", "Cancelled sale completedAt");
    requireNonEmptyString(sale.cancelledByUserId, "Cancelled sale cancelledByUserId");
    validateIsoTimestamp(sale.cancelledAt ?? "", "Cancelled sale cancelledAt");
    requireNonEmptyString(sale.cancellationReason, "Cancelled sale cancellationReason");

    if (Date.parse(sale.completedAt!) < Date.parse(sale.createdAt)) {
      throw new Error("completedAt must not be earlier than createdAt.");
    }

    if (Date.parse(sale.cancelledAt!) < Date.parse(sale.completedAt!)) {
      throw new Error("cancelledAt must not be earlier than completedAt.");
    }

    if (sale.lines.length === 0) {
      throw new Error("Cancelled sale requires at least one sale line.");
    }
  }

  // Deep line inspection and arithmetic verification
  let computedSubtotalKobo = 0;
  let computedDiscountKobo = 0;
  let computedLineTotalKobo = 0;
  const seenLineIds = new Set<string>();

  for (const line of sale.lines) {
    if (!line || typeof line !== "object") {
      throw new Error("Sale line must be a valid object.");
    }

    requireNonEmptyString(line.id, "Sale line id");
    if (seenLineIds.has(line.id)) {
      throw new Error(`Duplicate line id '${line.id}' in sale transaction.`);
    }
    seenLineIds.add(line.id);

    if (!line.itemSnapshot || typeof line.itemSnapshot !== "object") {
      throw new Error(`Sale line '${line.id}' must include an itemSnapshot.`);
    }

    if (line.itemSnapshot.businessId !== sale.businessId) {
      throw new Error(
        `Sale line '${line.id}' businessId '${line.itemSnapshot.businessId}' does not match transaction businessId '${sale.businessId}'.`,
      );
    }

    if (line.subtotalKobo !== line.itemSnapshot.subtotalKobo) {
      throw new Error(
        `Sale line '${line.id}' subtotalKobo (${line.subtotalKobo}) does not match snapshot subtotalKobo (${line.itemSnapshot.subtotalKobo}).`,
      );
    }

    if (line.discountApplied) {
      if (line.discountKobo !== line.discountApplied.discountKobo) {
        throw new Error(
          `Sale line '${line.id}' discountKobo (${line.discountKobo}) does not match discountApplied.discountKobo (${line.discountApplied.discountKobo}).`,
        );
      }
    } else {
      if (line.discountKobo !== 0) {
        throw new Error(`Sale line '${line.id}' discountKobo must be 0 when no discount is applied.`);
      }
    }

    const expectedLineTotal = calculateFinalSaleTotal(line.subtotalKobo, line.discountKobo);
    if (line.lineTotalKobo !== expectedLineTotal) {
      throw new Error(
        `Sale line '${line.id}' lineTotalKobo (${line.lineTotalKobo}) does not equal expected (${expectedLineTotal}).`,
      );
    }

    computedSubtotalKobo += line.subtotalKobo;
    computedDiscountKobo += line.discountKobo;
    computedLineTotalKobo += line.lineTotalKobo;
  }

  if (sale.subtotalKobo !== computedSubtotalKobo) {
    throw new Error(
      `Sale subtotalKobo (${sale.subtotalKobo}) does not match sum of line subtotals (${computedSubtotalKobo}).`,
    );
  }

  if (sale.discountTotalKobo !== computedDiscountKobo) {
    throw new Error(
      `Sale discountTotalKobo (${sale.discountTotalKobo}) does not match sum of line discounts (${computedDiscountKobo}).`,
    );
  }

  const expectedSaleTotal = calculateFinalSaleTotal(sale.subtotalKobo, sale.discountTotalKobo);
  if (sale.totalKobo !== expectedSaleTotal) {
    throw new Error(
      `Sale totalKobo (${sale.totalKobo}) does not match calculateFinalSaleTotal (${expectedSaleTotal}).`,
    );
  }

  if (sale.totalKobo !== computedLineTotalKobo) {
    throw new Error(
      `Sale totalKobo (${sale.totalKobo}) does not match sum of line totals (${computedLineTotalKobo}).`,
    );
  }
}
