/**
 * FundFlox Sales Catalogue Foundation
 *
 * Implements business-created products and services, categories,
 * variants, configurable integer kobo pricing, fractional quantity policies,
 * business ownership validation, lifecycle status tracking (active/disabled/archived),
 * and immutable historical sale-line snapshots.
 *
 * All monetary amounts are stored in integer kobo.
 * All quantities use scaled integers (QUANTITY_SCALE = 10,000).
 */

import {
  calculateSubtotal,
  parseQuantity,
  QuantityUnits,
} from "../finance/sales";
import { SaleLineContext } from "../finance/discountRules";

/**
 * Distinguishes physical goods from services.
 * Both products and services support custom pricing and fractional/whole quantities.
 */
export type CatalogItemType = "product" | "service";

/**
 * Lifecycle status for catalogue entities.
 * - active: Available for new sales line items.
 * - disabled: Temporarily unavailable for new sales; preserved in catalogue.
 * - archived: Retired from the active catalogue; hidden from pickers; never hard-deleted.
 */
export type CatalogStatus = "active" | "disabled" | "archived";

/**
 * Business-defined catalogue category.
 */
export interface Category {
  readonly id: string;
  readonly businessId: string;
  readonly name: string;
  readonly description?: string;
  readonly status: CatalogStatus;
}

/**
 * Product or service variant representing a specific size, tier, or material.
 */
export interface CatalogVariant {
  readonly id: string;
  readonly businessId: string;
  readonly catalogItemId: string;
  readonly name: string;
  /** Unit price in integer kobo */
  readonly unitPriceKobo: number;
  readonly sku?: string;
  readonly status: CatalogStatus;
}

/**
 * Business-created product or service catalogue item.
 */
export interface CatalogItem {
  readonly id: string;
  readonly businessId: string;
  readonly name: string;
  readonly type: CatalogItemType;
  readonly description?: string;
  readonly categoryId?: string;

  /**
   * Explicit variant configuration:
   * - true: Pricing is strictly defined by variants; item-level unitPriceKobo is prohibited.
   * - false: Pricing is defined by item-level unitPriceKobo; variants are prohibited.
   */
  readonly hasVariants: boolean;

  /**
   * Configurable quantity policy:
   * - false: Whole numbers only (e.g. printing copies, retail packs).
   * - true: Fractional quantities with up to 4 decimal places (e.g. hourly services, weight/length).
   */
  readonly allowFractionalQuantity: boolean;

  /**
   * Unit price in integer kobo when hasVariants is false.
   * Must not be defined when hasVariants is true.
   */
  readonly unitPriceKobo?: number;

  readonly status: CatalogStatus;
}

/**
 * Immutable historical snapshot of a catalogue item at the time of sale.
 * Preserves original details, unit price, quantity, and subtotal independently
 * of subsequent catalogue edits, price increases, or item archival.
 */
export interface SaleLineSnapshot {
  readonly businessId: string;
  readonly catalogItemId: string;
  readonly catalogItemName: string;
  readonly itemType: CatalogItemType;
  readonly variantId?: string;
  readonly variantName?: string;
  readonly categoryId?: string;
  readonly categoryName?: string;
  readonly unitPriceKobo: number;
  readonly quantityUnits: QuantityUnits;
  readonly allowFractionalQuantity: boolean;
  readonly subtotalKobo: number;
}

/**
 * Validates a category definition.
 */
export function validateCategory(category: Category): void {
  if (!category || typeof category !== "object") {
    throw new Error("Category must be a valid object.");
  }

  if (!category.id || typeof category.id !== "string" || category.id.trim() === "") {
    throw new Error("Category requires a non-empty string id.");
  }

  if (!category.businessId || typeof category.businessId !== "string" || category.businessId.trim() === "") {
    throw new Error("Category requires a non-empty string businessId.");
  }

  if (!category.name || typeof category.name !== "string" || category.name.trim() === "") {
    throw new Error("Category requires a non-empty string name.");
  }

  if (!isValidStatus(category.status)) {
    throw new Error("Category status must be 'active', 'disabled', or 'archived'.");
  }
}

/**
 * Validates a catalogue variant definition.
 */
export function validateCatalogVariant(variant: CatalogVariant): void {
  if (!variant || typeof variant !== "object") {
    throw new Error("Catalog variant must be a valid object.");
  }

  if (!variant.id || typeof variant.id !== "string" || variant.id.trim() === "") {
    throw new Error("Catalog variant requires a non-empty string id.");
  }

  if (!variant.businessId || typeof variant.businessId !== "string" || variant.businessId.trim() === "") {
    throw new Error("Catalog variant requires a non-empty string businessId.");
  }

  if (!variant.catalogItemId || typeof variant.catalogItemId !== "string" || variant.catalogItemId.trim() === "") {
    throw new Error("Catalog variant requires a non-empty string catalogItemId.");
  }

  if (!variant.name || typeof variant.name !== "string" || variant.name.trim() === "") {
    throw new Error("Catalog variant requires a non-empty string name.");
  }

  if (!Number.isSafeInteger(variant.unitPriceKobo) || variant.unitPriceKobo < 0) {
    throw new Error("Variant unit price must be a non-negative safe integer in kobo.");
  }

  if (variant.sku !== undefined) {
    if (typeof variant.sku !== "string" || variant.sku.trim() === "") {
      throw new Error("Variant sku must be a non-empty string when provided.");
    }
  }

  if (!isValidStatus(variant.status)) {
    throw new Error("Variant status must be 'active', 'disabled', or 'archived'.");
  }
}

/**
 * Validates a catalogue item definition.
 */
export function validateCatalogItem(item: CatalogItem): void {
  if (!item || typeof item !== "object") {
    throw new Error("Catalog item must be a valid object.");
  }

  if (!item.id || typeof item.id !== "string" || item.id.trim() === "") {
    throw new Error("Catalog item requires a non-empty string id.");
  }

  if (!item.businessId || typeof item.businessId !== "string" || item.businessId.trim() === "") {
    throw new Error("Catalog item requires a non-empty string businessId.");
  }

  if (!item.name || typeof item.name !== "string" || item.name.trim() === "") {
    throw new Error("Catalog item requires a non-empty string name.");
  }

  if (item.type !== "product" && item.type !== "service") {
    throw new Error("Catalog item type must be either 'product' or 'service'.");
  }

  if (typeof item.hasVariants !== "boolean") {
    throw new Error("hasVariants must be a boolean.");
  }

  if (typeof item.allowFractionalQuantity !== "boolean") {
    throw new Error("allowFractionalQuantity must be a boolean.");
  }

  if (item.categoryId !== undefined) {
    if (typeof item.categoryId !== "string" || item.categoryId.trim() === "") {
      throw new Error("Catalog item categoryId must be a non-empty string when provided.");
    }
  }

  if (!isValidStatus(item.status)) {
    throw new Error("Catalog item status must be 'active', 'disabled', or 'archived'.");
  }

  // Enforce explicit variant pricing rules
  if (item.hasVariants) {
    if (item.unitPriceKobo !== undefined) {
      throw new Error("Catalog items configured with variants must not define an item-level unitPriceKobo.");
    }
  } else {
    if (item.unitPriceKobo === undefined) {
      throw new Error("Catalog items without variants require a valid unitPriceKobo.");
    }
    if (!Number.isSafeInteger(item.unitPriceKobo) || item.unitPriceKobo < 0) {
      throw new Error("Catalog item unit price must be a non-negative safe integer in kobo.");
    }
  }
}

/**
 * Validates business ownership consistency across related catalogue records.
 *
 * Rules:
 * - Category must share the exact businessId as the item.
 * - When a category is supplied, the item must have a categoryId matching category.id.
 *   An unrelated category is strictly rejected and cannot be attached.
 * - Variant must share the exact businessId and catalogItemId as the item.
 */
export function validateBusinessConsistency(
  item: CatalogItem,
  category?: Category,
  variant?: CatalogVariant,
): void {
  if (category) {
    validateCategory(category);
    if (category.businessId !== item.businessId) {
      throw new Error("Category businessId does not match catalog item businessId.");
    }
    if (!item.categoryId || item.categoryId !== category.id) {
      throw new Error("Item categoryId does not match the provided category.");
    }
  }

  if (variant) {
    validateCatalogVariant(variant);
    if (variant.businessId !== item.businessId) {
      throw new Error("Variant businessId does not match catalog item businessId.");
    }
    if (variant.catalogItemId !== item.id) {
      throw new Error("Variant catalogItemId does not match the catalog item id.");
    }
  }
}

/**
 * Checks whether an item and its optional variant can be sold.
 *
 * Rules:
 * - Item must be active (disabled or archived items cannot be sold).
 * - If a variant is selected, it must be active (disabled or archived variants cannot be sold).
 * - Category archival or disabling alone does NOT prevent active items from being sold.
 */
export function canItemBeSold(
  item: CatalogItem,
  variant?: CatalogVariant,
): boolean {
  if (item.status !== "active") {
    return false;
  }

  if (variant && variant.status !== "active") {
    return false;
  }

  return true;
}

/**
 * Resolves the unit price in integer kobo for a sale line.
 *
 * Enforces:
 * 1. If item.hasVariants is true:
 *    - An availableVariants collection must be supplied and non-empty.
 *    - An explicit variant must be selected.
 *    - The selected variant is resolved from availableVariants, using its authoritative record.
 *    - Validates business ownership and catalog item ownership.
 *    - Prohibits silent fallback to item-level pricing.
 * 2. If item.hasVariants is false:
 *    - Variants must not be selected.
 *    - availableVariants must not be provided.
 *    - Uses item.unitPriceKobo.
 */
export function resolveItemUnitPrice(
  item: CatalogItem,
  variant?: CatalogVariant | string,
  availableVariants?: CatalogVariant[],
): number {
  if (item.hasVariants) {
    if (!availableVariants || availableVariants.length === 0) {
      throw new Error("Available variants collection is required for items configured with variants.");
    }

    if (!variant) {
      throw new Error("Variant selection is required for items with variants.");
    }

    const selectedId = typeof variant === "string" ? variant : variant.id;
    const authoritativeVariant = availableVariants.find((v) => v.id === selectedId);

    if (!authoritativeVariant) {
      throw new Error("Selected variant does not belong to the available variants for this item.");
    }

    validateCatalogVariant(authoritativeVariant);
    if (authoritativeVariant.catalogItemId !== item.id) {
      throw new Error("Variant does not belong to this catalog item.");
    }
    if (authoritativeVariant.businessId !== item.businessId) {
      throw new Error("Variant businessId does not match catalog item businessId.");
    }
    if (authoritativeVariant.status !== "active") {
      throw new Error(`Cannot sell variant with status '${authoritativeVariant.status}'.`);
    }

    return authoritativeVariant.unitPriceKobo;
  }

  // item.hasVariants is false
  if (variant !== undefined) {
    throw new Error("Variants cannot be selected for items configured without variants.");
  }

  if (availableVariants !== undefined) {
    throw new Error("Available variants collection cannot be provided for items configured without variants.");
  }

  if (item.unitPriceKobo === undefined) {
    throw new Error("Item does not have a configured unit price.");
  }

  if (!Number.isSafeInteger(item.unitPriceKobo) || item.unitPriceKobo < 0) {
    throw new Error("Item unit price must be a non-negative safe integer in kobo.");
  }

  return item.unitPriceKobo;
}

/**
 * Parameters for creating an immutable sale line snapshot.
 */
export interface CreateSaleLineSnapshotParams {
  item: CatalogItem;
  quantityInput: string;
  variant?: CatalogVariant | string;
  category?: Category;
  availableVariants?: CatalogVariant[];
}

/**
 * Creates an immutable historical snapshot of a catalogue sale line.
 *
 * Enforces:
 * 1. Category Guarantee: When item.categoryId is set, the corresponding category record is required
 *    and verified. If item has no categoryId, an unrelated category cannot be provided.
 * 2. Authoritative Variant Record: For items with variants, resolves the selected variant from
 *    availableVariants and uses its authoritative name, price, and status (preventing tampered inputs).
 * 3. Explicit Variant Rules: Items with variants strictly require availableVariants and a selected variant.
 * 4. Saleability checks: Item and variant must be active.
 * 5. Quantity validation: Whole numbers vs fractional up to 4 decimal places per item policy.
 * 6. Half-up kobo subtotal calculation.
 * 7. Immutability: Readonly properties sealed with Object.freeze.
 */
export function createSaleLineSnapshot(
  params: CreateSaleLineSnapshotParams,
): SaleLineSnapshot {
  const { item, quantityInput, variant, category, availableVariants } = params;

  validateCatalogItem(item);

  // Category Guarantee
  if (item.categoryId !== undefined) {
    if (!category) {
      throw new Error("Category record is required when catalog item defines a categoryId.");
    }
    validateBusinessConsistency(item, category, undefined);
  } else {
    if (category) {
      throw new Error("Category cannot be provided for an item without a categoryId.");
    }
  }

  // Status check: Item must be active
  if (item.status === "disabled") {
    throw new Error("Cannot sell a disabled catalogue item.");
  }
  if (item.status === "archived") {
    throw new Error("Cannot sell an archived catalogue item.");
  }

  // Variant resolution using authoritative record
  let resolvedVariant: CatalogVariant | undefined = undefined;

  if (item.hasVariants) {
    if (!availableVariants || availableVariants.length === 0) {
      throw new Error("Available variants collection is required for items configured with variants.");
    }
    if (!variant) {
      throw new Error("Variant selection is required for items with variants.");
    }

    const selectedId = typeof variant === "string" ? variant : variant.id;
    const authoritative = availableVariants.find((v) => v.id === selectedId);

    if (!authoritative) {
      throw new Error("Selected variant does not belong to the available variants for this item.");
    }

    validateBusinessConsistency(item, undefined, authoritative);

    if (authoritative.status === "disabled") {
      throw new Error("Cannot sell a disabled variant.");
    }
    if (authoritative.status === "archived") {
      throw new Error("Cannot sell an archived variant.");
    }

    resolvedVariant = authoritative;
  } else {
    if (variant !== undefined) {
      throw new Error("Variants cannot be selected for items configured without variants.");
    }
    if (availableVariants !== undefined) {
      throw new Error("Available variants collection cannot be provided for items configured without variants.");
    }
  }

  // Resolve unit price from authoritative sources
  const unitPriceKobo = resolveItemUnitPrice(item, resolvedVariant, availableVariants);

  // Parse quantity using item's fractional policy
  const quantityUnits = parseQuantity(quantityInput, item.allowFractionalQuantity);

  // Calculate subtotal using core arithmetic primitive
  const subtotalKobo = calculateSubtotal(unitPriceKobo, quantityUnits);

  return Object.freeze({
    businessId: item.businessId,
    catalogItemId: item.id,
    catalogItemName: item.name,
    itemType: item.type,
    variantId: resolvedVariant?.id,
    variantName: resolvedVariant?.name,
    categoryId: item.categoryId,
    categoryName: category?.name,
    unitPriceKobo,
    quantityUnits,
    allowFractionalQuantity: item.allowFractionalQuantity,
    subtotalKobo,
  });
}

/**
 * Extracts a SaleLineContext from an immutable snapshot for direct consumption
 * by the existing discount engine (evaluateDiscountRulesForLineItem, authorizeRuleSelection).
 */
export function snapshotToSaleLineContext(
  snapshot: SaleLineSnapshot,
): SaleLineContext {
  return {
    catalogItemId: snapshot.catalogItemId,
    variantId: snapshot.variantId,
    categoryId: snapshot.categoryId,
    quantityUnits: snapshot.quantityUnits,
    subtotalKobo: snapshot.subtotalKobo,
  };
}

/**
 * Checks if a status string is a valid CatalogStatus.
 */
function isValidStatus(status: unknown): status is CatalogStatus {
  return status === "active" || status === "disabled" || status === "archived";
}
