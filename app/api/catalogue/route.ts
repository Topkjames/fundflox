import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  mapCatalogItemRow,
  mapCatalogVariantRow,
  mapCategoryRow,
  mapDiscountRuleRow,
} from "../../../lib/sales/persistence/supabaseProviders";
import { resolveServerBusinessContext } from "../../../lib/server/businessContext";

function contextErrorResponse(kind: "unconfigured" | "unauthenticated" | "schema_not_ready", message?: string) {
  if (kind === "unauthenticated") {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (kind === "unconfigured") {
    return NextResponse.json({ error: "Cloud persistence is not configured.", localMode: true }, { status: 503 });
  }
  return NextResponse.json(
    { error: message ?? "Multi-tenant schema is not ready.", schemaNotReady: true },
    { status: 503 },
  );
}

export async function GET() {
  const ctx = await resolveServerBusinessContext();
  if (ctx.kind !== "ok") {
    return contextErrorResponse(ctx.kind, ctx.kind === "schema_not_ready" ? ctx.message : undefined);
  }

  const { supabase, businessId, businessName, role } = ctx.session;
  const [catRes, itemRes, varRes, ruleRes] = await Promise.all([
    supabase.from("catalog_categories").select("*").eq("business_id", businessId).order("created_at", { ascending: true }),
    supabase.from("catalog_items").select("*").eq("business_id", businessId).order("created_at", { ascending: true }),
    supabase.from("catalog_variants").select("*").eq("business_id", businessId).order("created_at", { ascending: true }),
    supabase.from("discount_rules").select("*").eq("business_id", businessId).order("created_at", { ascending: true }),
  ]);

  const firstErr = catRes.error || itemRes.error || varRes.error || ruleRes.error;
  if (firstErr) {
    return NextResponse.json({ error: firstErr.message }, { status: 500 });
  }

  return NextResponse.json({
    businessId,
    businessName,
    role,
    categories: (catRes.data ?? []).map(mapCategoryRow),
    items: (itemRes.data ?? []).map(mapCatalogItemRow),
    variants: (varRes.data ?? []).map(mapCatalogVariantRow),
    discountRules: (ruleRes.data ?? []).map(mapDiscountRuleRow),
  });
}

export async function POST(request: NextRequest) {
  const ctx = await resolveServerBusinessContext();
  if (ctx.kind !== "ok") {
    return contextErrorResponse(ctx.kind, ctx.kind === "schema_not_ready" ? ctx.message : undefined);
  }

  const { supabase, businessId } = ctx.session;
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const action = body.action;

  if (action === "createCategory") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return NextResponse.json({ error: "Category name is required." }, { status: 400 });
    const id = `cat_${randomUUID()}`;
    const { data, error } = await supabase
      .from("catalog_categories")
      .insert({ business_id: businessId, id, name, status: "active" })
      .select("*")
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ category: mapCategoryRow(data) }, { status: 201 });
  }

  if (action === "createItem") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const type = body.type === "service" ? "service" : "product";
    const hasVariants = Boolean(body.hasVariants);
    const allowFractionalQuantity = Boolean(body.allowFractionalQuantity);
    const categoryId = typeof body.categoryId === "string" && body.categoryId.trim() ? body.categoryId.trim() : null;
    const unitPriceKobo = Number(body.unitPriceKobo);

    if (!name) return NextResponse.json({ error: "Item name is required." }, { status: 400 });
    if (!hasVariants && (!Number.isSafeInteger(unitPriceKobo) || unitPriceKobo < 0)) {
      return NextResponse.json({ error: "Enter a valid price in kobo." }, { status: 400 });
    }

    const itemId = `item_${randomUUID()}`;
    const { data: itemRow, error: itemErr } = await supabase
      .from("catalog_items")
      .insert({
        business_id: businessId,
        id: itemId,
        name,
        type,
        category_id: categoryId,
        has_variants: hasVariants,
        allow_fractional_quantity: allowFractionalQuantity,
        unit_price_kobo: hasVariants ? null : unitPriceKobo,
        status: "active",
      })
      .select("*")
      .single();
    if (itemErr) return NextResponse.json({ error: itemErr.message }, { status: 400 });

    const rawVariants = Array.isArray(body.variants) ? body.variants : [];
    const createdVariants = [];
    if (hasVariants) {
      if (rawVariants.length === 0) {
        return NextResponse.json({ error: "At least one variant is required when variants are enabled." }, { status: 400 });
      }
      for (const v of rawVariants) {
        if (!v || typeof v !== "object") continue;
        const vObj = v as Record<string, unknown>;
        const vName = typeof vObj.name === "string" ? vObj.name.trim() : "";
        const vPrice = Number(vObj.unitPriceKobo);
        if (!vName || !Number.isSafeInteger(vPrice) || vPrice < 0) {
          return NextResponse.json({ error: "Each variant needs a name and valid price." }, { status: 400 });
        }
        const { data: vRow, error: vErr } = await supabase
          .from("catalog_variants")
          .insert({
            business_id: businessId,
            id: `var_${randomUUID()}`,
            catalog_item_id: itemId,
            name: vName,
            unit_price_kobo: vPrice,
            status: "active",
          })
          .select("*")
          .single();
        if (vErr) return NextResponse.json({ error: vErr.message }, { status: 400 });
        createdVariants.push(mapCatalogVariantRow(vRow));
      }
    }

    return NextResponse.json(
      { item: mapCatalogItemRow(itemRow), variants: createdVariants },
      { status: 201 },
    );
  }

  if (action === "createDiscountRule") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const discountType = body.discountType === "fixed" ? "fixed" : "percentage";
    const discountValue = Number(body.discountValue);
    const scopeType =
      body.scopeType === "variant" ||
      body.scopeType === "catalogItem" ||
      body.scopeType === "category"
        ? body.scopeType
        : "business";
    const scopeTargetId =
      scopeType === "business"
        ? null
        : typeof body.scopeTargetId === "string" && body.scopeTargetId.trim()
          ? body.scopeTargetId.trim()
          : null;
    const minQuantityUnits =
      body.minQuantityUnits !== undefined && body.minQuantityUnits !== null
        ? Number(body.minQuantityUnits)
        : null;
    const maxQuantityUnits =
      body.maxQuantityUnits !== undefined && body.maxQuantityUnits !== null
        ? Number(body.maxQuantityUnits)
        : null;

    if (!name) return NextResponse.json({ error: "Rule name is required." }, { status: 400 });
    if (!Number.isSafeInteger(discountValue) || discountValue < 0) {
      return NextResponse.json({ error: "Invalid discount value." }, { status: 400 });
    }
    if (scopeType !== "business" && !scopeTargetId) {
      return NextResponse.json({ error: "Select a target for this discount scope." }, { status: 400 });
    }

    const { data, error } = await supabase
      .from("discount_rules")
      .insert({
        business_id: businessId,
        id: `rule_${randomUUID()}`,
        name,
        enabled: true,
        discount_type: discountType,
        discount_value: discountValue,
        scope_type: scopeType,
        scope_target_id: scopeTargetId,
        min_quantity_units: minQuantityUnits,
        max_quantity_units: maxQuantityUnits,
      })
      .select("*")
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ discountRule: mapDiscountRuleRow(data) }, { status: 201 });
  }

  return NextResponse.json({ error: "Unsupported catalogue action." }, { status: 400 });
}
