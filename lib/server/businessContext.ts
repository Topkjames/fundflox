import type { SupabaseClient } from "@supabase/supabase-js";
import type { DiscountPermissions } from "../finance/discountRules";
import type { SalesOperationalPermissions, SalesRequestContext } from "../sales/service";
import { getSupabaseEnv } from "../supabase/env";
import { createSupabaseServerClient } from "../supabase/server";

export type BusinessRole = "owner" | "manager" | "cashier";

export interface ResolvedBusinessSession {
  readonly supabase: SupabaseClient;
  readonly userId: string;
  readonly businessId: string;
  readonly businessName: string;
  readonly role: BusinessRole;
  readonly requestContext: SalesRequestContext;
}

export function permissionsForRole(role: BusinessRole): {
  operationalPermissions: SalesOperationalPermissions;
  discountPermissions: DiscountPermissions;
} {
  if (role === "owner") {
    return {
      operationalPermissions: {
        canCreateDraft: true,
        canUpdateDraft: true,
        canCompleteSale: true,
        canCancelSale: true,
        canViewSales: true,
      },
      discountPermissions: {
        canApplyConfiguredDiscounts: true,
        canApplyNonMatchingRules: true,
        canApplyManualDiscounts: true,
        maxManualDiscountBasisPoints: 10000,
      },
    };
  }

  if (role === "manager") {
    return {
      operationalPermissions: {
        canCreateDraft: true,
        canUpdateDraft: true,
        canCompleteSale: true,
        canCancelSale: true,
        canViewSales: true,
      },
      discountPermissions: {
        canApplyConfiguredDiscounts: true,
        canApplyNonMatchingRules: true,
        canApplyManualDiscounts: true,
        maxManualDiscountBasisPoints: 2000,
      },
    };
  }

  return {
    operationalPermissions: {
      canCreateDraft: true,
      canUpdateDraft: true,
      canCompleteSale: true,
      canCancelSale: false,
      canViewSales: true,
    },
    discountPermissions: {
      canApplyConfiguredDiscounts: true,
      canApplyNonMatchingRules: false,
      canApplyManualDiscounts: false,
    },
  };
}

export type BusinessContextResolution =
  | { kind: "ok"; session: ResolvedBusinessSession }
  | { kind: "unconfigured" }
  | { kind: "unauthenticated" }
  | { kind: "schema_not_ready"; message: string };

export async function resolveServerBusinessContext(): Promise<BusinessContextResolution> {
  if (!getSupabaseEnv()) {
    return { kind: "unconfigured" };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { kind: "unauthenticated" };
  }

  const { data, error } = await supabase.rpc("app_bootstrap_user_business", {
    p_business_name: "My Business",
  });

  if (error) {
    return {
      kind: "schema_not_ready",
      message:
        "Multi-tenant schema is not yet applied in Supabase. Run the migrations in supabase/migrations/ to enable server-verified business sales.",
    };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.user_id || !row.business_id) {
    return {
      kind: "schema_not_ready",
      message: "Business membership could not be resolved.",
    };
  }

  const role: BusinessRole =
    row.role === "owner" || row.role === "manager" || row.role === "cashier"
      ? row.role
      : "cashier";
  const perms = permissionsForRole(role);

  return {
    kind: "ok",
    session: {
      supabase,
      userId: String(row.user_id),
      businessId: String(row.business_id),
      businessName: String(row.business_name ?? "My Business"),
      role,
      requestContext: {
        userId: String(row.user_id),
        businessId: String(row.business_id),
        operationalPermissions: perms.operationalPermissions,
        discountPermissions: perms.discountPermissions,
      },
    },
  };
}
