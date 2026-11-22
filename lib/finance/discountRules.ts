
/**
 * FundFlox Configurable Discount Rules Engine
 *
 * Implements configurable discount rules, scope precedence,
 * inclusive quantity range matching, overlap validation,
 * Option C selector evaluation, and employee authorization.
 *
 * All monetary amounts are stored in integer kobo.
 * All quantities are stored as scaled integers (QUANTITY_SCALE = 10,000).
 */

import {
  BASIS_POINTS_SCALE,
  calculateDiscount,
  calculatePercentageDiscount,
  DiscountInput,
  QuantityUnits,
} from "./sales";

/**
 * Target scopes for discount rules.
 *
 * Specificity precedence (highest to lowest):
 * 1. variant (rank 4)
 * 2. catalogItem (rank 3)
 * 3. category (rank 2)
 * 4. business (rank 1)
 */
export type DiscountRuleScope =
  | { type: "variant"; variantId: string }
  | { type: "catalogItem"; catalogItemId: string }
  | { type: "category"; categoryId: string }
  | { type: "business" };

export type DiscountScopeType = DiscountRuleScope["type"];

export const SCOPE_PRECEDENCE: Record<DiscountScopeType, number> = {
  variant: 4,
  catalogItem: 3,
  category: 2,
  business: 1,
};

/**
 * Validation status of a rule's discount against the current sale line subtotal.
 */
export type DiscountRuleValidationStatus = "valid" | "exceeds_subtotal";

/**
 * Configurable discount rule definition.
 */
export interface DiscountRule {
  id: string;
  name: string;
  enabled: boolean;
  discount: DiscountInput;
  scope: DiscountRuleScope;
  minQuantityUnits?: QuantityUnits;
  maxQuantityUnits?: QuantityUnits;
}

/**
 * Context of a sale line item evaluated against discount rules.
 * Compatible with both products and services via catalogItemId.
 */
export interface SaleLineContext {
  catalogItemId: string;
  variantId?: string;
  categoryId?: string;
  quantityUnits: QuantityUnits;
  subtotalKobo: number;
}

/**
 * Result of evaluating a rule for the Option C discount selector.
 *
 * Provides complete visibility into all enabled business rules,
 * distinguishing visibility, scope applicability, quantity matching,
 * subtotal validation, and best-match highlighting.
 */
export interface DiscountRuleEvaluation {
  rule: DiscountRule;
  /** Whether the rule's scope applies to the current catalogue item, variant, or category */
  isApplicableScope: boolean;
  /** Whether the entered quantity falls within the rule's quantity range */
  matchesQuantity: boolean;
  /** Whether this is the single best matching rule to highlight */
  isBestMatch: boolean;
  /**
   * The calculated discount in integer kobo if valid for the current subtotal.
   * Null when the discount cannot be applied (e.g. fixed discount exceeds line subtotal).
   */
  potentialDiscountKobo: number | null;
  /** Validation status against the line subtotal */
  validationStatus: DiscountRuleValidationStatus;
}

/**
 * Employee discount permissions and limits.
 */
export interface DiscountPermissions {
  canApplyConfiguredDiscounts: boolean;
  canApplyNonMatchingRules: boolean;
  canApplyManualDiscounts: boolean;
  maxManualDiscountBasisPoints?: number;
  maxManualDiscountKobo?: number;
}

/**
 * Returns the numerical precedence rank for a given scope.
 */
export function getScopePrecedence(scope: DiscountRuleScope): number {
  return SCOPE_PRECEDENCE[scope.type];
}

/**
 * Generates a canonical string key representing the exact scope target.
 * Rules with the same scope key share the exact same scope.
 */
export function getScopeKey(scope: DiscountRuleScope): string {
  switch (scope.type) {
    case "variant":
      return `variant:${scope.variantId}`;
    case "catalogItem":
      return `catalogItem:${scope.catalogItemId}`;
    case "category":
      return `category:${scope.categoryId}`;
    case "business":
      return "business";
  }
}

/**
 * Validates a single discount rule structure and values.
 */
export function validateDiscountRule(rule: DiscountRule): void {
  if (!rule || typeof rule !== "object") {
    throw new Error("Discount rule must be a valid object.");
  }

  if (!rule.id || typeof rule.id !== "string" || rule.id.trim() === "") {
    throw new Error("Discount rule must have a non-empty string id.");
  }

  if (!rule.name || typeof rule.name !== "string" || rule.name.trim() === "") {
    throw new Error("Discount rule must have a non-empty string name.");
  }

  if (typeof rule.enabled !== "boolean") {
    throw new Error("Discount rule enabled status must be a boolean.");
  }

  // Validate scope
  if (!rule.scope || typeof rule.scope !== "object") {
    throw new Error("Discount rule must define a valid scope.");
  }

  switch (rule.scope.type) {
    case "variant":
      if (!rule.scope.variantId || typeof rule.scope.variantId !== "string" || rule.scope.variantId.trim() === "") {
        throw new Error("Variant scope requires a non-empty variantId.");
      }
      break;
    case "catalogItem":
      if (!rule.scope.catalogItemId || typeof rule.scope.catalogItemId !== "string" || rule.scope.catalogItemId.trim() === "") {
        throw new Error("Catalog item scope requires a non-empty catalogItemId.");
      }
      break;
    case "category":
      if (!rule.scope.categoryId || typeof rule.scope.categoryId !== "string" || rule.scope.categoryId.trim() === "") {
        throw new Error("Category scope requires a non-empty categoryId.");
      }
      break;
    case "business":
      break;
    default:
      throw new Error("Unsupported discount rule scope type.");
  }

  // Validate quantity bounds
  if (rule.minQuantityUnits !== undefined) {
    if (!Number.isSafeInteger(rule.minQuantityUnits) || rule.minQuantityUnits <= 0) {
      throw new Error("minQuantityUnits must be a positive safe integer.");
    }
  }

  if (rule.maxQuantityUnits !== undefined) {
    if (!Number.isSafeInteger(rule.maxQuantityUnits) || rule.maxQuantityUnits <= 0) {
      throw new Error("maxQuantityUnits must be a positive safe integer.");
    }
  }

  if (
    rule.minQuantityUnits !== undefined &&
    rule.maxQuantityUnits !== undefined &&
    rule.minQuantityUnits > rule.maxQuantityUnits
  ) {
    throw new Error("minQuantityUnits cannot be greater than maxQuantityUnits.");
  }

  // Validate discount input
  if (!rule.discount || typeof rule.discount !== "object") {
    throw new Error("Discount rule must specify a valid discount.");
  }

  if (rule.discount.type === "percentage") {
    if (
      !Number.isSafeInteger(rule.discount.basisPoints) ||
      rule.discount.basisPoints < 0 ||
      rule.discount.basisPoints > BASIS_POINTS_SCALE
    ) {
      throw new Error("Percentage discount must be between 0 and 10,000 basis points.");
    }
  } else if (rule.discount.type === "fixed") {
    if (
      !Number.isSafeInteger(rule.discount.amountKobo) ||
      rule.discount.amountKobo < 0
    ) {
      throw new Error("Fixed discount amount must be a non-negative safe integer in kobo.");
    }
  } else {
    throw new Error("Discount type must be either 'percentage' or 'fixed'.");
  }
}

/**
 * Checks whether two inclusive quantity ranges overlap.
 */
export function rangesOverlap(a: DiscountRule, b: DiscountRule): boolean {
  const minA = a.minQuantityUnits ?? 1;
  const maxA = a.maxQuantityUnits ?? Number.MAX_SAFE_INTEGER;

  const minB = b.minQuantityUnits ?? 1;
  const maxB = b.maxQuantityUnits ?? Number.MAX_SAFE_INTEGER;

  return Math.max(minA, minB) <= Math.min(maxA, maxB);
}

/**
 * Validates a set of discount rules.
 *
 * Ensures each rule is valid and rejects overlapping inclusive
 * quantity ranges for rules sharing the exact same scope.
 */
export function validateRuleSet(rules: DiscountRule[]): void {
  for (const rule of rules) {
    validateDiscountRule(rule);
  }

  // Group enabled rules by scope key to check for overlaps
  const scopeMap = new Map<string, DiscountRule[]>();

  for (const rule of rules) {
    if (!rule.enabled) {
      continue;
    }

    const key = getScopeKey(rule.scope);
    const existing = scopeMap.get(key) ?? [];

    for (const other of existing) {
      if (rangesOverlap(rule, other)) {
        throw new Error(
          `Discount rules "${rule.name}" and "${other.name}" have overlapping quantity ranges for the same scope.`,
        );
      }
    }

    existing.push(rule);
    scopeMap.set(key, existing);
  }
}

/**
 * Checks if a rule's scope applies to a sale line item.
 */
export function isRuleApplicableToScope(
  rule: DiscountRule,
  context: SaleLineContext,
): boolean {
  switch (rule.scope.type) {
    case "variant":
      return (
        context.variantId !== undefined &&
        context.variantId === rule.scope.variantId
      );
    case "catalogItem":
      return context.catalogItemId === rule.scope.catalogItemId;
    case "category":
      return (
        context.categoryId !== undefined &&
        context.categoryId === rule.scope.categoryId
      );
    case "business":
      return true;
  }
}

/**
 * Checks if an entered quantity falls within a rule's inclusive quantity range.
 */
export function isQuantityInRange(
  rule: DiscountRule,
  quantityUnits: QuantityUnits,
): boolean {
  if (!Number.isSafeInteger(quantityUnits) || quantityUnits <= 0) {
    throw new Error("Quantity must be a positive safe integer.");
  }

  if (rule.minQuantityUnits !== undefined && quantityUnits < rule.minQuantityUnits) {
    return false;
  }

  if (rule.maxQuantityUnits !== undefined && quantityUnits > rule.maxQuantityUnits) {
    return false;
  }

  return true;
}

/**
 * Evaluates configured rules for a line item to power the Option C discount selector.
 *
 * Requirements:
 * 1. Complete Visibility: Returns EVERY enabled discount rule configured for the business,
 *    including rules with different scopes or non-matching quantities.
 * 2. Independent Evaluation: Evaluates isApplicableScope, matchesQuantity, validationStatus,
 *    potentialDiscountKobo, and isBestMatch independently for each rule.
 * 3. Subtotal Validation: Fixed discounts exceeding subtotal return potentialDiscountKobo: null
 *    and validationStatus: "exceeds_subtotal", without crashing or silently capping.
 * 4. Best Match Rules: A rule can only be isBestMatch when enabled, scope-applicable,
 *    quantity-matching, and valid against line subtotal.
 * 5. Deterministic Sorting:
 *    - Best match first.
 *    - Scope-applicable rules before non-applicable rules.
 *    - Scope precedence descending (variant > catalogItem > category > business).
 *    - Minimum quantity ascending.
 *    - Rule name alphabetically.
 */
export function evaluateDiscountRulesForLineItem(
  rules: DiscountRule[],
  context: SaleLineContext,
): DiscountRuleEvaluation[] {
  validateSaleLineContext(context);

  // Validate all rules upfront so malformed rules cannot produce valid previews
  for (const rule of rules) {
    validateDiscountRule(rule);
  }

  // 1. Complete visibility: include all enabled rules configured for the business
  const enabledRules = rules.filter((rule) => rule.enabled);

  if (enabledRules.length === 0) {
    return [];
  }

  // 2. Independently evaluate each enabled rule
  interface IntermediateEvaluation {
    rule: DiscountRule;
    isApplicableScope: boolean;
    matchesQuantity: boolean;
    potentialDiscountKobo: number | null;
    validationStatus: DiscountRuleValidationStatus;
  }

  const intermediateList: IntermediateEvaluation[] = enabledRules.map((rule) => {
    const isApplicableScope = isRuleApplicableToScope(rule, context);
    const matchesQuantity = isQuantityInRange(rule, context.quantityUnits);

    let potentialDiscountKobo: number | null = null;
    let validationStatus: DiscountRuleValidationStatus = "valid";

    if (rule.discount.type === "percentage") {
      potentialDiscountKobo = calculatePercentageDiscount(
        context.subtotalKobo,
        rule.discount.basisPoints,
      );
      validationStatus = "valid";
    } else {
      if (rule.discount.amountKobo > context.subtotalKobo) {
        potentialDiscountKobo = null;
        validationStatus = "exceeds_subtotal";
      } else {
        potentialDiscountKobo = rule.discount.amountKobo;
        validationStatus = "valid";
      }
    }

    return {
      rule,
      isApplicableScope,
      matchesQuantity,
      potentialDiscountKobo,
      validationStatus,
    };
  });

  // 3. Find the single best matching rule
  // Must satisfy: isApplicableScope === true AND matchesQuantity === true AND validationStatus === "valid"
  const qualifyingCandidates = intermediateList.filter(
    (item) =>
      item.isApplicableScope &&
      item.matchesQuantity &&
      item.validationStatus === "valid",
  );

  let bestMatchRuleId: string | null = null;

  if (qualifyingCandidates.length > 0) {
    const sortedCandidates = [...qualifyingCandidates].sort((a, b) => {
      const precDiff =
        getScopePrecedence(b.rule.scope) - getScopePrecedence(a.rule.scope);
      if (precDiff !== 0) {
        return precDiff;
      }

      const minA = a.rule.minQuantityUnits ?? 0;
      const minB = b.rule.minQuantityUnits ?? 0;
      if (minB !== minA) {
        return minB - minA;
      }

      return a.rule.id.localeCompare(b.rule.id);
    });

    bestMatchRuleId = sortedCandidates[0].rule.id;
  }

  // 4. Construct final evaluations
  const evaluations: DiscountRuleEvaluation[] = intermediateList.map((item) => ({
    rule: item.rule,
    isApplicableScope: item.isApplicableScope,
    matchesQuantity: item.matchesQuantity,
    isBestMatch: bestMatchRuleId !== null && item.rule.id === bestMatchRuleId,
    potentialDiscountKobo: item.potentialDiscountKobo,
    validationStatus: item.validationStatus,
  }));

  // 5. Deterministic sorting:
  // 1. Best match first.
  // 2. Applicable rules before non-applicable rules.
  // 3. Scope specificity descending.
  // 4. Minimum quantity ascending.
  // 5. Rule name alphabetically.
  return evaluations.sort((a, b) => {
    if (a.isBestMatch && !b.isBestMatch) return -1;
    if (!a.isBestMatch && b.isBestMatch) return 1;

    if (a.isApplicableScope && !b.isApplicableScope) return -1;
    if (!a.isApplicableScope && b.isApplicableScope) return 1;

    const precDiff =
      getScopePrecedence(b.rule.scope) - getScopePrecedence(a.rule.scope);
    if (precDiff !== 0) return precDiff;

    const minA = a.rule.minQuantityUnits ?? 0;
    const minB = b.rule.minQuantityUnits ?? 0;
    if (minA !== minB) return minA - minB;

    return a.rule.name.localeCompare(b.rule.name);
  });
}

/**
 * Validates and authorizes the selection of a configured discount rule.
 *
 * Performs independent verification of the original rule and sale-line context:
 * - Does not trust client-supplied evaluation flags.
 * - Rechecks rule validity and enabled status.
 * - Rechecks scope applicability.
 * - Rechecks quantity matching or explicit override permissions.
 * - Rechecks discount amount against line subtotal.
 * - Rechecks employee discount permissions.
 *
 * Returns the calculated discount in integer kobo.
 */
export function authorizeRuleSelection(
  rule: DiscountRule,
  context: SaleLineContext,
  permissions: DiscountPermissions,
): number {
  validateSaleLineContext(context);
  validateDiscountRule(rule);

  if (!rule.enabled) {
    throw new Error("Cannot apply a disabled discount rule.");
  }

  if (!isRuleApplicableToScope(rule, context)) {
    throw new Error("Discount rule does not apply to this catalogue item.");
  }

  if (!permissions.canApplyConfiguredDiscounts) {
    throw new Error("User is not authorised to apply discount rules.");
  }

  const matchesQuantity = isQuantityInRange(rule, context.quantityUnits);

  if (!matchesQuantity && !permissions.canApplyNonMatchingRules) {
    throw new Error(
      "User is not authorised to apply discount rules outside the matching quantity range.",
    );
  }

  if (
    rule.discount.type === "fixed" &&
    rule.discount.amountKobo > context.subtotalKobo
  ) {
    throw new Error("Discount cannot exceed the sales subtotal.");
  }

  // Calculate discount using core sales primitive.
  return calculateDiscount(context.subtotalKobo, rule.discount);
}

/**
 * Validates and authorizes an arbitrary manual discount.
 *
 * Enforces employee permissions and limits:
 * - Percentage: must not exceed maxManualDiscountBasisPoints.
 * - Fixed: must not exceed maxManualDiscountKobo.
 * Both types must not exceed the line subtotal.
 *
 * Returns the calculated discount in integer kobo.
 */
export function authorizeManualDiscount(
  discount: DiscountInput,
  subtotalKobo: number,
  permissions: DiscountPermissions,
): number {
  if (!Number.isSafeInteger(subtotalKobo) || subtotalKobo < 0) {
    throw new Error("Subtotal must be a non-negative safe integer in kobo.");
  }

  if (!permissions.canApplyManualDiscounts) {
    throw new Error("User is not authorised to apply manual discounts.");
  }

  if (discount.type === "percentage") {
    if (
      !Number.isSafeInteger(discount.basisPoints) ||
      discount.basisPoints < 0 ||
      discount.basisPoints > BASIS_POINTS_SCALE
    ) {
      throw new Error("Discount must be between 0% and 100%.");
    }

    if (
      permissions.maxManualDiscountBasisPoints !== undefined &&
      discount.basisPoints > permissions.maxManualDiscountBasisPoints
    ) {
      throw new Error(
        `Manual discount of ${discount.basisPoints / 100}% exceeds the maximum authorised limit of ${permissions.maxManualDiscountBasisPoints / 100}%.`,
      );
    }
  } else if (discount.type === "fixed") {
    if (
      !Number.isSafeInteger(discount.amountKobo) ||
      discount.amountKobo < 0
    ) {
      throw new Error("Discount must be a non-negative safe integer in kobo.");
    }

    if (
      permissions.maxManualDiscountKobo !== undefined &&
      discount.amountKobo > permissions.maxManualDiscountKobo
    ) {
      throw new Error(
        `Manual discount of ${discount.amountKobo} kobo exceeds the maximum authorised limit of ${permissions.maxManualDiscountKobo} kobo.`,
      );
    }
  }

  // Enforces discount <= subtotal and performs integer calculation.
  return calculateDiscount(subtotalKobo, discount);
}

/**
 * Validates a sale line context.
 */
function validateSaleLineContext(context: SaleLineContext): void {
  if (
    !context ||
    typeof context !== "object" ||
    !context.catalogItemId ||
    typeof context.catalogItemId !== "string" ||
    context.catalogItemId.trim() === ""
  ) {
    throw new Error("Sale line context requires a non-empty catalogItemId.");
  }

  if (
    !Number.isSafeInteger(context.quantityUnits) ||
    context.quantityUnits <= 0
  ) {
    throw new Error("Quantity must be a positive safe integer.");
  }

  if (
    !Number.isSafeInteger(context.subtotalKobo) ||
    context.subtotalKobo < 0
  ) {
    throw new Error("Subtotal must be a non-negative safe integer in kobo.");
  }
}
