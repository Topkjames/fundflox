"use client";

import { useState, type FormEvent } from "react";
import { formatNaira } from "../../lib/finance/money";
import type { PilotLedgerData } from "../../lib/pilot/storage";

interface Props {
  userId: string;
  ledger: PilotLedgerData;
  synced: boolean;
}

// Returns an error message, or null when the server deleted the records.
async function requestDelete(password: string, ids?: string[]): Promise<string | null> {
  try {
    const response = await fetch("/api/records", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, ids }),
    });
    if (response.ok) return null;
    const result = (await response.json().catch(() => null)) as { error?: string } | null;
    return result?.error ?? "Nothing was deleted. Try again.";
  } catch {
    return "Could not reach the server. Check your connection and try again.";
  }
}

function PasswordField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label>Administrator password
        <input type={visible ? "text" : "password"} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
      </label>
      <button type="button" className="text-button" aria-pressed={visible} onClick={() => setVisible((v) => !v)}>
        {visible ? "Hide password" : "Show password"}
      </button>
    </div>
  );
}

function DeleteAll({ userId }: { userId: string }) {
  const [password, setPassword] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const problem = await requestDelete(password);
    if (problem) {
      setError(problem);
      setBusy(false);
      return;
    }
    // Remove this browser's copies too, so old records are not offered for upload again.
    for (const key of Object.keys(window.localStorage)) {
      const isUserRecord = key.startsWith("fundflox.") && key.includes(userId);
      if (isUserRecord || key === "fundflox.pilot.ledger.v1") window.localStorage.removeItem(key);
    }
    window.location.reload();
  }

  return (
    <div className="panel settings-panel">
      <div className="panel-heading"><div><span className="eyebrow">ADMINISTRATOR</span><h2>Delete all records</h2></div></div>
      <p className="field-note">
        This permanently deletes your ledger, targets and voice notes. Click Backup first if you may need your ledger again.
      </p>
      <form className="settings-form" onSubmit={submit}>
        <PasswordField value={password} onChange={setPassword} />
        <label>
          <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} /> I understand this cannot be undone
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" className="button button-danger" disabled={busy || !password || !understood}>
          {busy ? "Deleting…" : "Delete all records"}
        </button>
      </form>
    </div>
  );
}

function DeleteSelected({ ledger, synced }: { ledger: PilotLedgerData; synced: boolean }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const records = [
    ...ledger.sales.map((r) => ({ id: r.id, date: r.date, type: "Sale", text: r.description, kobo: r.totalKobo })),
    ...ledger.expenses.map((r) => ({ id: r.id, date: r.date, type: "Expense", text: r.description, kobo: r.amountKobo })),
    ...ledger.allocations.map((r) => ({ id: r.id, date: r.date, type: "Set aside", text: r.purpose, kobo: r.amountKobo })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const chosen = selected.filter((id) => records.some((r) => r.id === id));
  const allChosen = records.length > 0 && chosen.length === records.length;

  function toggle(id: string) {
    setSelected((list) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!window.confirm(`Permanently delete ${chosen.length} selected record(s), including their payments?`)) return;
    setBusy(true);
    setError("");
    const problem = await requestDelete(password, chosen);
    if (problem) {
      setError(problem);
      setBusy(false);
      return;
    }
    window.location.reload();
  }

  return (
    <div className="panel settings-panel">
      <div className="panel-heading"><div><span className="eyebrow">ADMINISTRATOR</span><h2>Delete selected records</h2></div></div>
      <p className="field-note">Deleting a sale or expense also deletes its payments.</p>
      {!synced && <p className="form-error">Wait until your records are synced to your account before deleting.</p>}
      {records.length === 0 ? (
        <p className="field-note">There are no records to delete.</p>
      ) : (
        <form className="settings-form" onSubmit={submit}>
          <label>
            <input type="checkbox" checked={allChosen} onChange={() => setSelected(allChosen ? [] : records.map((r) => r.id))} /> Select all ({records.length})
          </label>
          <div style={{ maxHeight: 280, overflowY: "auto", display: "grid", gap: 8 }}>
            {records.map((r) => (
              <label key={r.id}>
                <input type="checkbox" checked={chosen.includes(r.id)} onChange={() => toggle(r.id)} />{" "}
                {r.date} · {r.type} · {r.text} · {formatNaira(r.kobo)}
              </label>
            ))}
          </div>
          <PasswordField value={password} onChange={setPassword} />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button type="submit" className="button button-danger" disabled={busy || !synced || !password || chosen.length === 0}>
            {busy ? "Deleting…" : `Delete selected (${chosen.length})`}
          </button>
        </form>
      )}
    </div>
  );
}

export default function DeleteRecords({ userId, ledger, synced }: Props) {
  return (
    <>
      <DeleteSelected ledger={ledger} synced={synced} />
      <DeleteAll userId={userId} />
    </>
  );
}
