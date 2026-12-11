import { connection } from "next/server";
import { classifyStoredLedger } from "../../lib/pilot/storage";
import type { PilotLedgerData } from "../../lib/pilot/storage";
import { getSupabaseEnv } from "../../lib/supabase/env";
import { createSupabaseServerClient } from "../../lib/supabase/server";
import LedgerApp from "../LedgerApp";

interface PageProps {
  searchParams: Promise<{ authError?: string }>;
}

export const instant = false;

export default async function Home({ searchParams }: PageProps) {
  await connection();
  const { authError } = await searchParams;
  if (!getSupabaseEnv()) {
    return (
      <LedgerApp
        userId="device"
        email=""
        cloudLedger={null}
        cloudVersion={null}
        localMode
        initialSyncError="Cloud sign-in is not configured. Records are saved on this device."
      />
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authLookupError } = await supabase.auth.getUser();
  if (authLookupError && authLookupError.name !== "AuthSessionMissingError") {
    return (
      <main className="loading-screen">
        <div className="load-card">
          <h1>Could not check your sign-in</h1>
          <p>Please refresh and try again.</p>
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="loading-screen">
        <div className="load-card">
          <p className="eyebrow">FUNDFLOX PILOT</p>
          <h1>Keep your shop records safe</h1>
          <p>Sign in with Google to access your account ledger across devices.</p>
          {authError && <p className="form-error" role="alert">Google sign-in did not complete. Please try again.</p>}
          <a className="button button-primary" href="/auth/login">Continue with Google</a>
        </div>
      </main>
    );
  }

  const { data: row, error: ledgerError } = await supabase
    .from("ledgers")
    .select("version,data")
    .eq("user_id", user.id)
    .maybeSingle();
  if (ledgerError) {
    if (ledgerError.code === "PGRST205") {
      return (
        <LedgerApp
          userId={user.id}
          email={user.email ?? ""}
          cloudLedger={null}
          cloudVersion={null}
          initialSyncError="Cloud storage is not ready: apply the Supabase ledger migration. Changes can be saved on this device until then."
        />
      );
    }
    return (
      <main className="loading-screen">
        <div className="load-card">
          <h1>Your account ledger could not be loaded</h1>
          <p>Please check your connection and refresh. Your records have not been changed.</p>
          <form action="/auth/logout" method="post">
            <button className="button button-outline" type="submit">Sign out</button>
          </form>
        </div>
      </main>
    );
  }

  let cloudLedger: PilotLedgerData | null = null;
  let cloudVersion: number | null = null;
  if (row) {
    const classified = classifyStoredLedger(JSON.stringify(row.data));
    if (classified.kind !== "saved") {
      return (
        <main className="loading-screen">
          <div className="load-card">
            <h1>Your account ledger needs attention</h1>
            <p>The cloud data did not pass ledger validation. No changes were made.</p>
            <form action="/auth/logout" method="post">
              <button className="button button-outline" type="submit">Sign out</button>
            </form>
          </div>
        </main>
      );
    }
    cloudLedger = classified.ledger;
    cloudVersion = Number(row.version);
    if (!Number.isSafeInteger(cloudVersion) || cloudVersion < 1) {
      return (
        <main className="loading-screen">
          <div className="load-card">
            <h1>Your account ledger has an invalid version</h1>
            <p>No changes were made. Please contact support before editing.</p>
          </div>
        </main>
      );
    }
  }

  return (
    <LedgerApp
      userId={user.id}
      email={user.email ?? ""}
      cloudLedger={cloudLedger}
      cloudVersion={cloudVersion}
    />
  );
}
