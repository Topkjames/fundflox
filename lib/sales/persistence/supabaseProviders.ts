import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CatalogItem,
  CatalogItemType,
  CatalogStatus,
  CatalogVariant,
  Category,
} from "../../catalogue/catalog";
import type { DiscountRule, DiscountRuleScope } from "../../finance/discountRules";
import type { DiscountInput, QuantityUnits } from "../../finance/sales";
import type {
  CatalogueItemDetails,
  CatalogueProvider,
  DiscountRuleProvider,
} from "../service";

interface CatalogItemRow {
  business_id: string;
  id: string;
  name: string;
  type: CatalogItemType;
  description: string | null;
  category_id: string | null;
  has_variants: boolean;
  allow_fractional_quantity: boolean;
  unit_price_kobo: number | string | null;
  status: CatalogStatus;
}

interface CatalogVariantRow {
  business_id: string;
  id: string;
  catalog_item_id: string;
  name: string;
  unit_price_kobo: number | string;
  sku: string | null;
  status: CatalogStatus;
}

interface CategoryRow {
  business_id: string;
  id: string;
  name: string;
  description: string | null;
  status: CatalogStatus;
}

interface DiscountRuleRow {
  business_id: string;
  id: string;
  name: string;
  enabled: boolean;
  discount_type: "percentage" | "fixed";
  discount_value: number | string;
  scope_type: "variant" | "catalogItem" | "category" | "business";
  scope_target_id: string | null;
  min_quantity_units: number | string | null;
  max_quantity_units: number | string | null;
}

export function mapCatalogItemRow(row: CatalogItemRow): CatalogItem {
  return {
    id: row.id,
    businessId: row.business_id,
    name: row.name,
    type: row.type,
    ...(row.description !== null ? { description: row.description } : {}),
    ...(row.category_id !== null ? { categoryId: row.category_id } : {}),
    hasVariants: row.has_variants,
    allowFractionalQuantity: row.allow_fractional_quantity,
    ...(row.unit_price_kobo !== null ? { unitPriceKobo: Number(row.unit_price_kobo) } : {}),
    status: row.status,
  };
}

export function mapCatalogVariantRow(row: CatalogVariantRow): CatalogVariant {
  return {
    id: row.id,
    businessId: row.business_id,
    catalogItemId: row.catalog_item_id,
    name: row.name,
    unitPriceKobo: Number(row.unit_price_kobo),
    ...(row.sku !== null ? { sku: row.sku } : {}),
    status: row.status,
  };
}

export function mapCategoryRow(row: CategoryRow): Category {
  return {
    id: row.id,
    businessId: row.business_id,
    name: row.name,
    ...(row.description !== null ? { description: row.description } : {}),
    status: row.status,
  };
}

export function mapDiscountRuleRow(row: DiscountRuleRow): DiscountRule {
  const discount: DiscountInput =
    row.discount_type === "percentage"
      ? { type: "percentage", basisPoints: Number(row.discount_value) }
      : { type: "fixed", amountKobo: Number(row.discount_value) };

  let scope: DiscountRuleScope;
  if (row.scope_type === "variant") {
    scope = { type: "variant", variantId: row.scope_target_id ?? "" };
  } else if (row.scope_type === "catalogItem") {
    scope = { type: "catalogItem", catalogItemId: row.scope_target_id ?? "" };
  } else if (row.scope_type === "category") {
    scope = { type: "category", categoryId: row.scope_target_id ?? "" };
  } else {
    scope = { type: "business" };
  }

  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    discount,
    scope,
    ...(row.min_quantity_units !== null
      ? { minQuantityUnits: Number(row.min_quantity_units) as QuantityUnits }
      : {}),
    ...(row.max_quantity_units !== null
      ? { maxQuantityUnits: Number(row.max_quantity_units) as QuantityUnits }
      : {}),
  };
}

export class SupabaseCatalogueProvider implements CatalogueProvider {
  constructor(private readonly supabase: SupabaseClient) {}

  async getItemDetails(
    businessId: string,
    catalogItemId: string,
  ): Promise<CatalogueItemDetails | null> {
    const { data: itemData, error: itemErr } = await this.supabase
      .from("catalog_items")
      .select("*")
      .eq("business_id", businessId)
      .eq("id", catalogItemId)
      .maybeSingle();

    if (itemErr) throw new Error(itemErr.message);
    if (!itemData) return null;

    const item = mapCatalogItemRow(itemData as CatalogItemRow);

    const [catRes, variantsRes] = await Promise.all([
      item.categoryId
        ? this.supabase
            .from("catalog_categories")
            .select("*")
            .eq("business_id", businessId)
            .eq("id", item.categoryId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      item.hasVariants
        ? this.supabase
            .from("catalog_variants")
            .select("*")
            .eq("business_id", businessId)
            .eq("catalog_item_id", item.id)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (catRes.error) throw new Error(catRes.error.message);
    if (variantsRes.error) throw new Error(variantsRes.error.message);

    return {
      item,
      ...(catRes.data ? { category: mapCategoryRow(catRes.data as CategoryRow) } : {}),
      ...(variantsRes.data
        ? { variants: (variantsRes.data as CatalogVariantRow[]).map(mapCatalogVariantRow) }
        : {}),
    };
  }
}

export class SupabaseDiscountRuleProvider implements DiscountRuleProvider {
  constructor(private readonly supabase: SupabaseClient) {}

  async getActiveRules(businessId: string): Promise<readonly DiscountRule[]> {
    const { data, error } = await this.supabase
      .from("discount_rules")
      .select("*")
      .eq("business_id", businessId)
      .eq("enabled", true);

    if (error) throw new Error(error.message);
    return ((data ?? []) as DiscountRuleRow[]).map(mapDiscountRuleRow);
  }
}
