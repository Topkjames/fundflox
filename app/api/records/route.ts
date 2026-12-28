import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createEmptyLedgerV2 } from "../../../lib/pilot/ledgerV2";
import { classifyStoredLedger } from "../../../lib/pilot/storage";
import { getSupabaseEnv } from "../../../lib/supabase/env";
import { createSupabaseServerClient } from "../../../lib/supabase/server";

const digest = (value: string) => createHash("sha256").update(value).digest();
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

// Deletes all of the signed-in user's records, or only those listed in `ids`,
// after checking the administrator's password.
export async function DELETE(request: NextRequest) {
  const adminPassword = process.env.DELETE_ADMIN_PASSWORD;
  if (!adminPassword || !getSupabaseEnv()) return fail("Deleting records is not set up on this server.", 503);

  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail("Please sign in again.", 401);

  const body = (await request.json().catch(() => null)) as { password?: unknown; ids?: unknown } | null;
  if (typeof body?.password !== "string" || !timingSafeEqual(digest(body.password), digest(adminPassword))) {
    await new Promise((resolve) => setTimeout(resolve, 1500)); // slows down guessing
    return fail("Wrong administrator password. Nothing was deleted.", 403);
  }

  // No `ids` means delete everything. A bad list must never be treated that way.
  const ids = body.ids;
  if (ids !== undefined && !(Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === "string"))) {
    return fail("Choose at least one record. Nothing was deleted.", 400);
  }

  const { data: row, error: readError } = await supabase
    .from("ledgers").select("version,data").eq("user_id", user.id).maybeSingle();
  if (readError) return fail("Could not read your records. Nothing was deleted.", 500);

  if (ids && !row) return fail("Those records are not in your account yet. Nothing was deleted.", 409);

  if (row) {
    let nextData: unknown = createEmptyLedgerV2();
    if (ids) {
      const current = classifyStoredLedger(JSON.stringify(row.data));
      if (current.kind !== "saved") return fail("Your account records need attention. Nothing was deleted.", 409);
      const selected = new Set(ids as string[]);
      const keep = (record: { id: string }) => !selected.has(record.id);
      nextData = {
        ...current.ledger,
        sales: current.ledger.sales.filter(keep),
        expenses: current.ledger.expenses.filter(keep),
        allocations: current.ledger.allocations.filter(keep),
      };
    }

    const { data: updated, error } = await supabase
      .from("ledgers")
      .update({ data: nextData, version: Number(row.version) + 1 })
      .eq("user_id", user.id)
      .eq("version", row.version)
      .select("version");
    if (error || !updated?.length) return fail("Your records changed or could not be deleted. Try again.", 409);
  }

  return NextResponse.json({ ok: true });
}
