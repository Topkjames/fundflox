
"use client";

import Image from "next/image";
import DeleteRecords from "./_components/DeleteRecords";
import VoiceRecordButton, { VOICE_NOTES_EVENT } from "./_components/VoiceRecordButton";
import TypedText from "./_components/TypedText";
import CreditListPanel from "./_components/CreditListPanel";
import SalesWorkspace from "./_components/SalesWorkspace";
import TargetsWorkspace from "./_components/TargetsWorkspace";
import VoiceNotesPanel, { readWaitingVoiceNotesCount } from "./_components/VoiceNotesPanel";
import {
  useCallback,
  ChangeEvent,
  FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  calculateLedgerSummary,
  createEmptyLedger,
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_SALE_CATEGORIES,
  LedgerAllocation,
  LedgerExpense,
  LedgerPayment,
  LedgerPaymentMethod,
  LedgerPeriod,
  LedgerSale,
  outstandingSaleKobo,
  sumPayments,
} from "../lib/pilot/ledger";
import { confirmedOutstandingSaleKobo, isSaleEligibleForPayment } from "../lib/pilot/ledgerV2";
import { resolveInitialPayment, type InitialPaymentChoice } from "../lib/pilot/initialPayment";
import { formatNaira, nairaToKobo } from "../lib/finance/money";
import { answerWorkSphere } from "../lib/pilot/worksphere";
import { PilotLedgerCoordinator, PilotStorageStatus } from "../lib/pilot/ledgerCoordinator";
import { CloudLedgerStorage } from "../lib/pilot/cloudLedgerStorage";
import { createSupabaseBrowserClient } from "../lib/supabase/browser";
import { createSupabaseLedgerStore, LedgerStore } from "../lib/pilot/ledgerStore";
import {
  DISPLAY_PREFERENCES_EVENT,
  isAccentTheme,
  isDisplayPreferences,
  isTextSize,
  isTheme,
  THEME_STORAGE_KEY,
  type AccentTheme,
  type Theme,
  type TextSize,
} from "../lib/pilot/themePreference";
import {
  classifyBackupText,
  encodeRawStorageExport,
  isPilotLedgerStorageEvent,
  PilotLedgerReadResult,
  PilotLedgerData,
} from "../lib/pilot/storage";

type WorkSphereMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  source?: "gemini" | "basic";
};

function isWorkSphereReply(
  value: unknown,
): value is { answer: string; source: "gemini" | "basic" } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const reply = value as Record<string, unknown>;
  return typeof reply.answer === "string" &&
    (reply.source === "gemini" || reply.source === "basic");
}
const WEEKDAYS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 0, label: "Sun" },
];

type EntryKind = "sale" | "expense" | "allocation" | "payment";
type PaymentTarget = LedgerSale | LedgerExpense;

interface HomeRuntime {
  storage: CloudLedgerStorage;
  coordinator: PilotLedgerCoordinator;
}

type PendingUpload =
  | { file: File; state: "reading" }
  | { file: File; state: "valid"; candidate: PilotLedgerData; overrideDefaulted: boolean }
  | { file: File; state: "invalid"; reason: string }
  | { file: File; state: "compatibility-review"; paths: readonly string[] }
  | { file: File; state: "unsupported-version"; version: unknown };

function todayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function dateLabel(date: string): string {
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${date}T12:00:00`));
}

function readAmount(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  try {
    return nairaToKobo(value.replace(/,/g, ""));
  } catch {
    return null;
  }
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function periodEnd(period: LedgerPeriod, selectedDate: string): string {
  if (period === "day") return selectedDate;
  if (period === "year") return `${selectedDate.slice(0, 4)}-12-31`;
  const [year, month] = selectedDate.slice(0, 7).split("-").map(Number);
  return `${year}-${String(month).padStart(2, "0")}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;
}

function periodStart(period: LedgerPeriod, selectedDate: string): string {
  if (period === "day") return selectedDate;
  if (period === "year") return `${selectedDate.slice(0, 4)}-01-01`;
  return `${selectedDate.slice(0, 7)}-01`;
}

function periodLabel(period: LedgerPeriod, selectedDate: string): string {
  if (period === "day") return dateLabel(selectedDate);
  if (period === "year") return selectedDate.slice(0, 4);
  return new Intl.DateTimeFormat("en-NG", { month: "long", year: "numeric" })
    .format(new Date(`${selectedDate.slice(0, 7)}-01T12:00:00`));
}

function nairaDecimal(kobo: number): string {
  return `${Math.trunc(kobo / 100)}.${String(kobo % 100).padStart(2, "0")}`;
}

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function downloadFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function ledgerFromStatus(status: PilotStorageStatus): PilotLedgerData | null {
  switch (status.state) {
    case "new":
    case "saved":
    case "unsaved":
      return status.ledger;
    case "stale":
      return status.ledger;
    case "restoring":
      return ledgerFromStatus(status.previous);
    default:
      return null;
  }
}

function protectedRawValue(status: PilotStorageStatus): string | null {
  switch (status.state) {
    case "corrupted":
    case "compatibility-review":
    case "unsupported-version":
      return status.rawValue;
    case "stale":
      return status.protectedRawValue;
    case "restoring":
      return protectedRawValue(status.previous);
    default:
      return null;
  }
}

function storageStatusMessage(status: PilotStorageStatus): string {
  switch (status.state) {
    case "loading":
      return "Checking this browser’s ledger…";
    case "new":
      return "New ledger — changes are not saved until your first successful write.";
    case "saved":
      return "Saved in this browser.";
    case "unsaved":
      return `Unsaved changes — ${status.reason}`;
    case "corrupted":
      return `Stored data needs recovery: ${status.reason}`;
    case "compatibility-review":
      return "Stored data has unfamiliar fields. It is protected until you review or replace it.";
    case "unsupported-version":
      return "Stored data uses an unsupported ledger version and is protected.";
    case "unavailable":
      return `Browser storage is unavailable: ${status.reason}`;
    case "stale":
      return "This tab’s ledger is stale. Export local changes and reload before editing.";
    case "restoring":
      return "Saving the replacement ledger…";
  }
}

function isWritableStatus(status: PilotStorageStatus): boolean {
  return status.state === "new" || status.state === "saved" || status.state === "unsaved";
}

function rawExportBlob(value: string): { blob: Blob; extension: string } {
  const exported = encodeRawStorageExport(value);
  const bytes = new Uint8Array(exported.bytes.byteLength);
  bytes.set(exported.bytes);
  return {
    blob: new Blob([bytes], { type: exported.mimeType }),
    extension: exported.extension,
  };
}

function describeBackupClassification(result: PilotLedgerReadResult): string {
  switch (result.kind) {
    case "new":
      return "This file does not contain a supported ledger.";
    case "saved":
      return "Backup is valid.";
    case "corrupted":
      return result.reason;
    case "compatibility-review":
      return `Backup contains unfamiliar fields: ${result.paths.join(", ")}`;
    case "unsupported-version":
      return `Unsupported backup version: ${String(result.version ?? "missing")}`;
  }
}

function pendingUploadStatus(upload: PendingUpload): string {
  switch (upload.state) {
    case "reading":
      return "Reading backup. The original file is retained.";
    case "valid":
      return "Valid version-1 backup. Original file bytes remain available until restore succeeds or you discard it.";
    case "invalid":
      return `Backup rejected: ${upload.reason}. Original file bytes remain available for export.`;
    case "compatibility-review":
      return `Backup has unfamiliar fields: ${upload.paths.join(", ")}. Original file bytes remain available for export.`;
    case "unsupported-version":
      return `Unsupported backup version: ${String(upload.version ?? "missing")}. Original file bytes remain available for export.`;
  }
}

function selectPendingBackup(
  event: ChangeEvent<HTMLInputElement>,
  pendingRef: { current: PendingUpload | null },
  updatePendingUpload: (upload: PendingUpload | null) => void,
  setNotice: (notice: string) => void,
  coordinator: PilotLedgerCoordinator,
): void {
  const input = event.currentTarget;
  const file = input.files?.[0];
  if (!file) return;
  if (
    pendingRef.current &&
    !window.confirm("Replace the pending backup? Its original bytes will be discarded only if you confirm.")
  ) {
    input.value = "";
    return;
  }

  if (pendingRef.current) coordinator.discardRecoveryCandidate();
  updatePendingUpload({ file, state: "reading" });
  input.value = "";
  void (async () => {
    try {
      const bytes = await file.arrayBuffer();
      const decodedText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
      const parseText = decodedText.charCodeAt(0) === 0xfeff ? decodedText.slice(1) : decodedText;
      const result = classifyBackupText(parseText);
      if (pendingRef.current?.file !== file) return;

      switch (result.kind) {
        case "saved":
          updatePendingUpload({
            file,
            state: "valid",
            candidate: result.ledger,
            overrideDefaulted: result.overrideDefaulted,
          });
          setNotice("Backup validated. Review the replacement confirmation before restoring.");
          return;
        case "compatibility-review":
          updatePendingUpload({ file, state: "compatibility-review", paths: result.paths });
          setNotice(describeBackupClassification(result));
          return;
        case "unsupported-version":
          updatePendingUpload({ file, state: "unsupported-version", version: result.version });
          setNotice(describeBackupClassification(result));
          return;
        case "corrupted":
          updatePendingUpload({ file, state: "invalid", reason: result.reason });
          setNotice(describeBackupClassification(result));
          return;
        case "new":
          updatePendingUpload({ file, state: "invalid", reason: describeBackupClassification(result) });
          setNotice(describeBackupClassification(result));
      }
    } catch (error) {
      if (pendingRef.current?.file !== file) return;
      const reason = error instanceof Error ? error.message : "The backup could not be decoded.";
      updatePendingUpload({ file, state: "invalid", reason });
      setNotice(`Backup rejected: ${reason}. The original file remains available for export.`);
    }
  })();
}

function restorePendingUpload(
  upload: PendingUpload,
  coordinator: PilotLedgerCoordinator,
  updatePendingUpload: (upload: PendingUpload | null) => void,
  setNotice: (notice: string) => void,
): void {
  if (upload.state !== "valid") return;
  const status = coordinator.getSnapshot().storage;
  const hasUnsavedChanges = status.state === "unsaved" || (
    status.state === "stale" && status.hasUnsavedChanges
  );
  const message = [
    "Replace the records in this browser with this backup?",
    "The candidate becomes active only if storage accepts the replacement.",
    hasUnsavedChanges ? "You have unsaved changes; cancel and export them first if needed." : "",
    upload.overrideDefaulted
      ? "This backup omits or sets operatingDayOverrides to null; the approved v1 default will be {}."
      : "",
  ].filter(Boolean).join("\n\n");
  if (!window.confirm(message)) {
    setNotice("Restore cancelled. The original uploaded file remains available.");
    return;
  }

  const result = coordinator.replace(upload.candidate);
  if (!result.ok) {
    setNotice(`Restore did not complete: ${result.error}`);
    return;
  }
  updatePendingUpload(null);
  setNotice("Backup restored successfully.");
}

function exportOriginalStorage(rawValue: string): void {
  const exported = rawExportBlob(rawValue);
  downloadFile(
    exported.blob,
    `fundflox-original-storage-${todayKey()}.${exported.extension}`,
  );
}

export interface LedgerAppProps {
  userId: string;
  email: string;
  cloudLedger: PilotLedgerData | null;
  cloudVersion: number | null;
  initialSyncError?: string | null;
  localMode?: boolean;
}

export default function LedgerApp({
  userId,
  email,
  cloudLedger,
  cloudVersion,
  initialSyncError = null,
  localMode = false,
}: LedgerAppProps) {
  const [runtime] = useState<HomeRuntime>(() => {
    const cloudStore: LedgerStore = localMode
      ? {
          load: async () => null,
          save: async () => ({ kind: "conflict" as const }),
        }
      : {
          load: () => createSupabaseLedgerStore(userId, createSupabaseBrowserClient()).load(),
          save: (ledger: unknown, expectedVersion: number | null) =>
            createSupabaseLedgerStore(userId, createSupabaseBrowserClient()).save(ledger, expectedVersion),
        };
    const storage = new CloudLedgerStorage(
      () => window.localStorage,
      userId,
      cloudLedger,
      cloudVersion,
      cloudStore,
      initialSyncError,
    );
    return {
      storage,
      coordinator: new PilotLedgerCoordinator(storage),
    };
  });
  const coordinator = runtime.coordinator;
  const storage = runtime.storage;
  const snapshot = useSyncExternalStore(
    coordinator.subscribe,
    coordinator.getSnapshot,
    coordinator.getSnapshot,
  );
  const storageStatus = snapshot.storage;
  const ledger = ledgerFromStatus(storageStatus);
  const cloudSync = useSyncExternalStore(
    storage.subscribe,
    storage.getSnapshot,
    storage.getSnapshot,
  );
  const [theme, setTheme] = useState<Theme>("light");
  const [textSize, setTextSize] = useState<TextSize>("normal");
  const [accent, setAccent] = useState<AccentTheme>("fundflox");
  const [workSphereAiEnabled, setWorkSphereAiEnabled] = useState(true);
  const [workSpherePrivacyNoticeSeen, setWorkSpherePrivacyNoticeSeen] = useState(false);
  const [themeReady, setThemeReady] = useState(false);
  const [themeWarning, setThemeWarning] = useState("");
  const [page, setPage] = useState<"overview" | "targets" | "sales" | "credits" | "voice" | "activity" | "plan">("overview");
  const [waitingVoiceNotesCount, setWaitingVoiceNotesCount] = useState(() => readWaitingVoiceNotesCount(userId));
  useEffect(() => {
    const recount = () => setWaitingVoiceNotesCount(readWaitingVoiceNotesCount(userId));
    window.addEventListener(VOICE_NOTES_EVENT, recount);
    return () => window.removeEventListener(VOICE_NOTES_EVENT, recount);
  }, [userId]);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [notePrefillDate, setNotePrefillDate] = useState<string | null>(null);
  const [period, setPeriod] = useState<LedgerPeriod>("day");
  const [selectedDate, setSelectedDate] = useState("1970-01-01");
  const [entryKind, setEntryKind] = useState<EntryKind | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<PaymentTarget | null>(null);
  const [entryError, setEntryError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState("");
  const [pendingUpload, setPendingUpload] = useState<PendingUpload | null>(null);
  const pendingUploadRef = useRef<PendingUpload | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const recoveryInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();

    const onStorage = (event: StorageEvent) => {
      const storageArea = storage.getStorageArea();
      if (isPilotLedgerStorageEvent(event, storageArea)) {
        coordinator.markStale(event.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
    };
  }, [coordinator, storage]);

  useEffect(() => {
    const syncWhenOnline = () => { void storage.syncPending(); };
    window.addEventListener("online", syncWhenOnline);
    return () => window.removeEventListener("online", syncWhenOnline);
  }, [storage]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const savedPreference = window.localStorage.getItem(THEME_STORAGE_KEY);
        if (savedPreference === "light" || savedPreference === "dark") {
          setTheme(savedPreference);
        } else if (savedPreference) {
          const parsed: unknown = JSON.parse(savedPreference);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const preference = parsed as Record<string, unknown>;
            if (isTheme(preference.theme)) setTheme(preference.theme);
            if (isTextSize(preference.textSize)) setTextSize(preference.textSize);
            if (isAccentTheme(preference.accent)) setAccent(preference.accent);
            if (typeof preference.workSphereAiEnabled === "boolean") {
              setWorkSphereAiEnabled(preference.workSphereAiEnabled);
            }
            if (preference.workSpherePrivacyNoticeSeen === true) {
              setWorkSpherePrivacyNoticeSeen(true);
            }
          }
        }
      } catch (error) {
        setThemeWarning(error instanceof Error ? error.message : "The theme preference could not be read.");
      } finally {
        setThemeReady(true);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setSelectedDate(todayKey()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const syncDisplayPreferences = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (!isDisplayPreferences(detail)) return;
      setTheme(detail.theme);
      setTextSize(detail.textSize);
      setAccent(detail.accent);
    };
    window.addEventListener(DISPLAY_PREFERENCES_EVENT, syncDisplayPreferences);
    return () => window.removeEventListener(DISPLAY_PREFERENCES_EVENT, syncDisplayPreferences);
  }, []);

  useEffect(() => {
    if (!themeReady) return;
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.textSize = textSize;
    document.documentElement.dataset.accent = accent;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({
        theme,
        textSize,
        accent,
        workSphereAiEnabled,
        workSpherePrivacyNoticeSeen,
      }));
      window.dispatchEvent(new CustomEvent(DISPLAY_PREFERENCES_EVENT, {
        detail: { theme, textSize, accent },
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : "The theme preference could not be saved.";
      window.queueMicrotask(() => setThemeWarning(message));
    }
  }, [theme, textSize, accent, workSphereAiEnabled, workSpherePrivacyNoticeSeen, themeReady]);

  const updatePendingUpload = (upload: PendingUpload | null) => {
    pendingUploadRef.current = upload;
    setPendingUpload(upload);
  };

  const summary = useMemo(
    () => ledger ? calculateLedgerSummary(ledger, period, selectedDate) : null,
    [ledger, period, selectedDate],
  );

  const canWrite =
    snapshot.writerAccess.state === "owner" &&
    isWritableStatus(storageStatus) &&
    (!storage.requiresImport() || cloudSync.state === "error") &&
    cloudSync.state !== "conflict";
  const canReplace = snapshot.writerAccess.state === "owner";
  const rawValue = protectedRawValue(storageStatus);

  if (!ledger || !summary) {
    return (
      <main className="loading-screen">
        <div className="load-card">
          <Image className="load-brand-logo" src="/fundflox-logo.png" alt="Fundflox" width={3774} height={1043} priority />
          <p className="eyebrow">FUNDFLOX PILOT</p>
          <h1>{storageStatus.state === "loading" ? "Opening your books…" : "Your local data needs attention"}</h1>
          <p>{storageStatusMessage(storageStatus)}</p>
          {snapshot.writerAccess.state === "read-only" && (
            <p className="field-note">Read-only — {snapshot.writerAccess.reason}</p>
          )}
          {snapshot.operationError && <p className="form-error" role="alert">{snapshot.operationError}</p>}
          <div className="load-actions">
            {storageStatus.state === "unavailable" && (
              <button className="button button-light" onClick={() => coordinator.initialize()}>Retry storage check</button>
            )}
            <button className="button button-light" onClick={() => recoveryInput.current?.click()}>Select backup</button>
            <input
              ref={recoveryInput}
              className="visually-hidden"
              type="file"
              accept="application/json,.json"
              onChange={(event) => {
                selectPendingBackup(event, pendingUploadRef, updatePendingUpload, setNotice, coordinator);
              }}
            />
            {pendingUpload?.state === "valid" && (
              <button className="button button-primary" disabled={!canReplace} onClick={() => {
                restorePendingUpload(pendingUpload, coordinator, updatePendingUpload, setNotice);
              }}>Restore selected backup</button>
            )}
            {snapshot.recoveryCandidate && canReplace && (
              <button className="button button-primary" onClick={() => {
                const result = coordinator.retryReplacement();
                if (result.ok) {
                  updatePendingUpload(null);
                  setNotice("Backup restored successfully.");
                } else {
                  setNotice(result.error);
                }
              }}>Retry replacement</button>
            )}
            {pendingUpload && (
              <button className="button button-light" onClick={() => downloadFile(pendingUpload.file, pendingUpload.file.name)}>
                Export original upload
              </button>
            )}
            {pendingUpload && (
              <button className="button button-light" onClick={() => {
                if (!window.confirm("Discard this pending backup file? Its original bytes will no longer be available for export.")) return;
                coordinator.discardRecoveryCandidate();
                updatePendingUpload(null);
                setNotice("Pending backup discarded.");
              }}>Discard pending backup</button>
            )}
            {rawValue !== null && (
              <button className="button button-light" onClick={() => exportOriginalStorage(rawValue)}>
                Export original stored data
              </button>
            )}
            {storageStatus.state === "stale" && (
              <button className="button button-danger" onClick={() => {
                const confirmReload = storageStatus.hasUnsavedChanges
                  ? "This reload discards this tab’s unsaved in-memory changes. Export them first if needed. Reload?"
                  : "Reload the latest stored ledger and leave stale mode?";
                if (window.confirm(confirmReload)) window.location.reload();
              }}>Reload stored data</button>
            )}
            {["corrupted", "compatibility-review", "unsupported-version"].includes(storageStatus.state) && canReplace && (
              <button className="button button-danger" onClick={() => {
                if (!window.confirm("Replace the protected stored value with an empty ledger? This happens only if storage accepts the replacement.")) return;
                const result = coordinator.replace(createEmptyLedger());
                setNotice(result.ok ? "Empty ledger saved." : result.error);
              }}>Start fresh</button>
            )}
          </div>
          {pendingUpload && <p className="field-note">{pendingUploadStatus(pendingUpload)}</p>}
        </div>
      </main>
    );
  }

  const openEntry = (kind: EntryKind) => {
    if (!canWrite) {
      setNotice("Ledger editing is read-only until this tab has writable storage access.");
      return;
    }
    setEntryKind(kind);
    setEntryError("");
  };

  const savePayment = (form: FormData, target: PaymentTarget): string | null => {
    const amount = readAmount(form.get("amount"));
    const date = String(form.get("date") || selectedDate);
    if (!amount || !isValidDate(date)) return "Enter a valid payment date and amount.";
    const method = String(form.get("method")) as LedgerPaymentMethod;
    const isSale = "totalKobo" in target;
    const result = coordinator.commit((current, allocateId) => {
      if (current.version === 2) {
        if (isSale) {
          const sale = current.sales.find((item) => item.id === target.id);
          if (!sale || !isSaleEligibleForPayment(sale)) {
            throw new Error("This sale is not eligible for another payment.");
          }
          if (date < sale.date) throw new Error("A payment cannot be dated before the original record.");
          if (amount > confirmedOutstandingSaleKobo(sale)) {
            throw new Error("The payment cannot exceed the outstanding amount.");
          }
          const payments = [...sale.payments, { id: allocateId("payment"), date, amountKobo: amount, method }];
          const settlement = sumPayments(payments) === sale.totalKobo
            ? { kind: "full-payment" as const }
            : { kind: "partial-payment" as const };
          return {
            ...current,
            sales: current.sales.map((item) => item.id === sale.id
              ? { ...item, payments, settlement }
              : item),
          };
        }
        const expense = current.expenses.find((item) => item.id === target.id);
        if (!expense) throw new Error("The selected expense is no longer available.");
        if (date < expense.date) throw new Error("A payment cannot be dated before the original record.");
        if (amount > expense.amountKobo - sumPayments(expense.payments)) {
          throw new Error("The payment cannot exceed the outstanding amount.");
        }
        return {
          ...current,
          expenses: current.expenses.map((item) => item.id === expense.id
            ? {
                ...item,
                payments: [...item.payments, { id: allocateId("payment"), date, amountKobo: amount, method }],
              }
            : item),
        };
      }
      if (isSale) {
        const sale = current.sales.find((item) => item.id === target.id);
        if (!sale) throw new Error("The selected sale is no longer available.");
        if (date < sale.date) throw new Error("A payment cannot be dated before the original record.");
        if (amount > outstandingSaleKobo(sale)) {
          throw new Error("The payment cannot exceed the outstanding amount.");
        }
        return {
          ...current,
          sales: current.sales.map((item) => item.id === sale.id
            ? {
                ...item,
                payments: [...item.payments, { id: allocateId("payment"), date, amountKobo: amount, method }],
              }
            : item),
        };
      }

      const expense = current.expenses.find((item) => item.id === target.id);
      if (!expense) throw new Error("The selected expense is no longer available.");
      if (date < expense.date) throw new Error("A payment cannot be dated before the original record.");
      if (amount > expense.amountKobo - sumPayments(expense.payments)) {
        throw new Error("The payment cannot exceed the outstanding amount.");
      }
      return {
        ...current,
        expenses: current.expenses.map((item) => item.id === expense.id
          ? {
              ...item,
              payments: [...item.payments, { id: allocateId("payment"), date, amountKobo: amount, method }],
            }
          : item),
      };
    });
    if (!result.ok) return result.error;
    setNotice("Payment recorded.");
    return null;
  };

  const saveEntry = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setEntryError("");
    const form = new FormData(event.currentTarget);
    const date = String(form.get("date") || selectedDate);
    const description = String(form.get("description") || "").trim();
    const category = String(form.get("category") || "").trim();
    const amount = readAmount(form.get("amount"));
    if (!entryKind || entryKind === "payment") return;
    if (!isValidDate(date) || !amount) return setEntryError("Enter a valid date and amount.");

    if (entryKind === "allocation") {
      if (!category) return setEntryError("Enter what this set-aside is for.");
      const result = coordinator.commit((current, allocateId) => {
        const allocation: LedgerAllocation = {
          id: allocateId("allocation"),
          date,
          purpose: category,
          amountKobo: amount,
        };
        return { ...current, allocations: [allocation, ...current.allocations] };
      });
      if (!result.ok) return setEntryError(result.error);
      setNotice("Set-aside recorded. It is planning only, not an expense or cash transfer.");
    } else {
      if (!description || !category) return setEntryError("Add a description and choose a category.");
      const partialPayment = readAmount(form.get("initialPayment"));
      let initialPaymentKobo: number | null;
      try {
        initialPaymentKobo = resolveInitialPayment(
          form.get("paymentStatus"),
          amount,
          partialPayment,
        );
      } catch (error) {
        return setEntryError(error instanceof Error ? error.message : "Check the payment amount.");
      }
      const method: LedgerPaymentMethod = initialPaymentKobo === null
        ? "cash"
        : String(form.get("method")) as LedgerPaymentMethod;
      const kind = entryKind;
      const result = coordinator.commit((current, allocateId) => {
        const payments: LedgerPayment[] = initialPaymentKobo !== null
          ? [{
              id: allocateId("payment"),
              date,
              amountKobo: initialPaymentKobo,
              method,
            }]
          : [];
        if (kind === "sale") {
          if (current.version === 2) {
            const settlement = initialPaymentKobo === null
              ? { kind: "on-credit" as const }
              : initialPaymentKobo === amount
                ? { kind: "full-payment" as const }
                : { kind: "partial-payment" as const };
            const sale = {
              id: allocateId("sale"),
              date,
              description,
              category,
              totalKobo: amount,
              payments,
              settlement,
            };
            return { ...current, sales: [sale, ...current.sales] };
          }
          const sale: LedgerSale = {
            id: allocateId("sale"),
            date,
            description,
            category,
            totalKobo: amount,
            payments,
          };
          return { ...current, sales: [sale, ...current.sales] };
        }
        const expense: LedgerExpense = {
          id: allocateId("expense"),
          date,
          description,
          category,
          amountKobo: amount,
          payments,
        };
        return { ...current, expenses: [expense, ...current.expenses] };
      });
      if (!result.ok) return setEntryError(result.error);
      if (kind === "sale") {
        setNotice("Sale recorded. Any unpaid amount remains a receivable.");
      } else {
        setNotice("Expense recorded. A set-aside is not counted as an expense.");
      }
    }
    setEntryKind(null);
  };

  const exportBackup = () => {
    const currentLedger = ledgerFromStatus(coordinator.getSnapshot().storage);
    if (!currentLedger) return;
    downloadFile(
      new Blob([JSON.stringify(currentLedger, null, 2)], { type: "application/json" }),
      `fundflox-backup-${todayKey()}.json`,
    );
    setNotice("Backup downloaded. Keep it somewhere safe.");
  };

  const exportCsv = () => {
    const currentLedger = ledgerFromStatus(coordinator.getSnapshot().storage);
    if (!currentLedger) return;
    const rows = [
      ["Type", "Date", "Description", "Category", "Amount (NGN)", "Paid/received (NGN)", "Outstanding (NGN)"],
      ...currentLedger.sales.map((sale) => [
        "Sale", sale.date, sale.description, sale.category, nairaDecimal(sale.totalKobo),
        nairaDecimal(sumPayments(sale.payments)), nairaDecimal(outstandingSaleKobo(sale)),
      ]),
      ...currentLedger.expenses.map((expense) => [
        "Expense", expense.date, expense.description, expense.category, nairaDecimal(expense.amountKobo),
        nairaDecimal(sumPayments(expense.payments)),
        nairaDecimal(expense.amountKobo - sumPayments(expense.payments)),
      ]),
      ...currentLedger.allocations.map((allocation) => [
        "Set-aside", allocation.date, allocation.purpose, "Planning", nairaDecimal(allocation.amountKobo), "0.00", "0.00",
      ]),
    ];
    downloadFile(
      new Blob([rows.map((row) => row.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }),
      `fundflox-records-${todayKey()}.csv`,
    );
    setNotice("Records exported to CSV.");
  };

  const updateSettings = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const businessName = String(form.get("businessName") || "").trim();
    const goal = readAmount(form.get("dailyGoal"));
    const days = WEEKDAYS.filter(({ value }) => form.get(`weekday-${value}`) === "on").map(({ value }) => value);
    if (!goal || days.length === 0) {
      setNotice("Set a daily sales goal and select at least one regular operating day.");
      return;
    }
    const result = coordinator.commit((current) => ({
      ...current,
      businessName,
      dailySalesGoalKobo: goal,
      operatingWeekdays: days,
    }));
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    setNotice("Shop planning settings saved.");
  };

  const toggleSelectedOpenDay = () => {
    let wasOperatingDay = false;
    const result = coordinator.commit((current) => {
      wasOperatingDay = calculateLedgerSummary(current, period, selectedDate).isOperatingDay;
      return {
        ...current,
        operatingDayOverrides: {
          ...current.operatingDayOverrides,
          [selectedDate]: !wasOperatingDay,
        },
      };
    });
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    setNotice(wasOperatingDay ? "This date is marked as closed." : "This date is included as an open day.");
  };

  const retryLatest = () => {
    const result = coordinator.retryLatest();
    setNotice(result.ok ? "Changes saved in this browser." : result.error);
  };

  const uploadDeviceRecords = async () => {
    if (!ledger || !window.confirm("Upload this device’s records to your account? The device copy will be kept.")) return;
    try {
      const error = await storage.importLocalLedger(ledger);
      setNotice(error ?? "Device records uploaded and synced. The device copy is kept.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The device records could not be uploaded.");
    }
  };

  const syncStatusText = () => {
    switch (cloudSync.state) {
      case "checking": return "Checking account sync…";
      case "ready": return "Ready for your first account save.";
      case "import-required": return "Your device has records that are not in your account yet.";
      case "device-saved": return "Saved on this device — waiting to sync.";
      case "syncing": return "Saved on this device — syncing…";
      case "synced": return storage.hasConflictCopy()
        ? "Synced. A local conflicting copy is retained on this device."
        : "Synced to your account.";
      case "offline": return "Saved on this device — will sync when you’re online.";
      case "error": return cloudSync.message;
      case "conflict": return "Updated on another device, reload.";
    }
  };

  const retryReplacement = () => {
    const result = coordinator.retryReplacement();
    if (result.ok) {
      updatePendingUpload(null);
      setNotice("Backup restored successfully.");
    } else {
      setNotice(result.error);
    }
  };

  const discardPendingUpload = () => {
    if (!pendingUpload) return;
    if (!window.confirm("Discard this pending backup file? Its original bytes will no longer be available for export.")) return;
    coordinator.discardRecoveryCandidate();
    updatePendingUpload(null);
    setNotice("Pending backup discarded.");
  };

  const exportOriginalUpload = () => {
    if (!pendingUpload) return;
    downloadFile(pendingUpload.file, pendingUpload.file.name);
  };

  const exportRawStoredValue = () => {
    const currentRawValue = protectedRawValue(coordinator.getSnapshot().storage);
    if (currentRawValue === null) return;
    exportOriginalStorage(currentRawValue);
  };

  const restoreSelectedUpload = () => {
    const selected = pendingUploadRef.current;
    if (!selected || selected.state !== "valid") return;
    restorePendingUpload(selected, coordinator, updatePendingUpload, setNotice);
  };

  const confirmFullPayment = (sale: LedgerSale): string | null => {
    const outstanding = outstandingSaleKobo(sale);
    if (outstanding <= 0) return null;
    let createdPaymentId: string | null = null;
    const result = coordinator.commit((current, allocateId) => {
      const target = current.sales.find((item) => item.id === sale.id);
      if (!target) throw new Error("Sale not found.");
      const paymentId = allocateId("payment");
      createdPaymentId = paymentId;
      return {
        ...current,
        sales: current.sales.map((item) =>
          item.id === sale.id
            ? {
                ...item,
                payments: [
                  ...item.payments,
                  { id: paymentId, date: selectedDate, amountKobo: outstanding, method: "cash" },
                ],
              }
            : item,
        ),
      };
    });
    if (!result.ok) {
      setNotice(result.error);
      return null;
    }
    setNotice(`Confirmed full payment for ${sale.description}.`);
    return createdPaymentId;
  };

  const undoLastPayment = (saleId: string, paymentId: string) => {
    const result = coordinator.commit((current) => ({
      ...current,
      sales: current.sales.map((item) =>
        item.id === saleId
          ? { ...item, payments: item.payments.filter((p) => p.id !== paymentId) }
          : item,
      ),
    }));
    if (result.ok) setNotice("Payment confirmation undone.");
  };

  const saveOnboarding = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const businessName = String(form.get("businessName") || "").trim();
    const goal = readAmount(form.get("dailyGoal")) ?? 0;
    const operatingWeekdays = WEEKDAYS.filter((day) => form.get(`weekday-${day.value}`) === "on").map(
      (day) => day.value,
    );
    const result = coordinator.commit((current) => ({
      ...current,
      businessName: businessName || "My Business",
      dailySalesGoalKobo: goal,
      operatingWeekdays,
    }));
    if (result.ok) {
      setOnboardingDismissed(true);
      setNotice("Business profile saved. Welcome to Fundflox!");
    }
  };

  const selectBackup = (event: ChangeEvent<HTMLInputElement>) => {
    selectPendingBackup(event, pendingUploadRef, updatePendingUpload, setNotice, coordinator);
  };

  const transactions = [
    ...ledger.sales.map((record) => ({ kind: "sale" as const, date: record.date, record })),
    ...ledger.expenses.map((record) => ({ kind: "expense" as const, date: record.date, record })),
    ...ledger.allocations.map((record) => ({ kind: "allocation" as const, date: record.date, record })),
  ]
    .filter((item) => item.date >= periodStart(period, selectedDate) && item.date <= periodEnd(period, selectedDate))
    .filter((item) => !filter || `${"description" in item.record ? item.record.description : item.record.purpose} ${"category" in item.record ? item.record.category : ""}`.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date));
  const progress = summary.goalKobo > 0 ? Math.min(100, (summary.salesKobo / summary.goalKobo) * 100) : 0;

  const storageNotice = snapshot.operationError ?? (
    snapshot.writerAccess.state === "read-only"
      ? `Read-only — ${snapshot.writerAccess.reason}`
      : storageStatus.state === "unsaved" || storageStatus.state === "stale"
        ? storageStatusMessage(storageStatus)
        : storageStatus.state === "new"
          ? storageStatusMessage(storageStatus)
          : ""
  );

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setPage("overview"); }}>
          <Image
            className="brand-logo h-8 w-auto object-contain max-w-full"
            src="/fundflox-logo-dark.png"
            alt="Fundflox"
            width={3774}
            height={1043}
          />
          <span className="brand-subtitle">SHOP PILOT</span>
        </a>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          <NavButton active={page === "overview"} onClick={() => setPage("overview")} icon="▦">Overview</NavButton>
          <NavButton active={page === "targets"} onClick={() => setPage("targets")} icon="%">Targets &amp; Split</NavButton>
          <NavButton active={page === "sales"} onClick={() => setPage("sales")} icon="⊞">Sales &amp; Catalogue</NavButton>
          <NavButton active={page === "credits"} onClick={() => setPage("credits")} icon="◷">Credit List</NavButton>
          <NavButton active={page === "voice"} onClick={() => setPage("voice")} icon="●">
            Voice Notes{waitingVoiceNotesCount > 0 ? ` (${waitingVoiceNotesCount})` : ""}
          </NavButton>
          <NavButton active={page === "activity"} onClick={() => setPage("activity")} icon="↕">Activity</NavButton>
          <NavButton active={page === "plan"} onClick={() => setPage("plan")} icon="◎">Shop plan</NavButton>
        </nav>
        <div className="sidebar-bottom">
          <span className={`local-indicator ${storageStatus.state === "unsaved" ? "warning" : ""}`} />
          <div>
            <strong>{storageStatus.state === "saved" ? "Saved in this browser" : storageStatus.state === "new" ? "New ledger" : storageStatus.state === "unsaved" ? "Unsaved changes" : storageStatus.state === "stale" ? "Stale ledger" : "Storage review"}</strong>
            <small>{snapshot.writerAccess.state === "read-only" ? snapshot.writerAccess.reason : "Make regular backups"}</small>
          </div>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="mobile-brand">
            <Image className="brand-logo" src={theme === "dark" ? "/fundflox-logo-dark.png" : "/fundflox-logo-light.png"} alt="Fundflox" width={3774} height={1043} />
          </div>
          <div className="shop-heading"><span className="eyebrow">YOUR BUSINESS</span><strong>{ledger.businessName || "My shop"}</strong></div>
          <div className="top-actions">
            <span className="field-note account-email">{email}</span>
            <form action="/auth/logout" method="post">
              <button className="button button-outline signout-button" type="submit" aria-label="Sign out">
                <span className="signout-label">Sign out</span><span className="signout-icon" aria-hidden="true">↪</span>
              </button>
            </form>
            <button
              className="theme-toggle"
              type="button"
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}
            >{theme === "dark" ? "☀" : "☾"}</button>
            <button className="button button-outline" onClick={exportBackup}>↓ <span>Backup</span></button>
            <button className="button button-primary" disabled={!canWrite} onClick={() => openEntry("sale")}>＋ <span>Record sale</span></button>
          </div>
        </header>
        <nav className="mobile-nav" aria-label="Main navigation">
          <NavButton active={page === "overview"} onClick={() => setPage("overview")} icon="▦">Overview</NavButton>
          <NavButton active={page === "targets"} onClick={() => setPage("targets")} icon="%">Targets</NavButton>
          <NavButton active={page === "sales"} onClick={() => setPage("sales")} icon="⊞">Sales</NavButton>
          <NavButton active={page === "credits"} onClick={() => setPage("credits")} icon="◷">Credit</NavButton>
          <NavButton active={page === "voice"} onClick={() => setPage("voice")} icon="●">Voice{waitingVoiceNotesCount > 0 ? ` (${waitingVoiceNotesCount})` : ""}</NavButton>
          <NavButton active={page === "activity"} onClick={() => setPage("activity")} icon="↕">Activity</NavButton>
          <NavButton active={page === "plan"} onClick={() => setPage("plan")} icon="◎">Plan</NavButton>
        </nav>

        <div className="content">
          <div className="welcome-row">
            <div>
              <p className="eyebrow">SHOP MONEY, MADE CLEAR</p>
              <h1>
                {page === "overview"
                  ? "Good business starts with knowing your numbers."
                  : page === "targets"
                    ? "Daily targets & fund split."
                    : page === "sales"
                      ? "Catalogue, discounts & sales orders."
                      : page === "credits"
                        ? "Customer credit list."
                        : page === "voice"
                          ? "Voice notes for busy moments."
                          : page === "activity"
                            ? "Your business activity"
                            : "Plan around your shop."}
              </h1>
              <p className="intro">A simple daily money log for your shop. Record what you sell, collect, spend, and set aside.</p>
            </div>
            <div className="period-picker">
              <div className="period-tabs" role="tablist" aria-label="Reporting period">
                {(["day", "month", "year"] as const).map((item) => (
                  <button key={item} role="tab" aria-selected={period === item} className={period === item ? "selected" : ""} onClick={() => setPeriod(item)}>
                    {item === "day" ? "Day" : item === "month" ? "Month" : "Year"}
                  </button>
                ))}
              </div>
              {period === "day" ? (
                <input aria-label="Choose reporting date" type="date" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} />
              ) : period === "month" ? (
                <input aria-label="Choose reporting month" type="month" value={selectedDate.slice(0, 7)} onChange={(event) => event.target.value && setSelectedDate(`${event.target.value}-01`)} />
              ) : (
                <select aria-label="Choose reporting year" value={selectedDate.slice(0, 4)} onChange={(event) => setSelectedDate(`${event.target.value}-01-01`)}>
                  {Array.from({ length: 8 }, (_, index) => String(Number(selectedDate.slice(0, 4)) - index)).map((year) => <option key={year}>{year}</option>)}
                </select>
              )}
            </div>
          </div>

          {/* Always visible: this explains why editing may be blocked. */}
          <div className={`notice ${cloudSync.state === "conflict" || cloudSync.state === "error" ? "notice-warning" : ""}`} role="status">
            <span>{syncStatusText()}</span>
            {cloudSync.state === "import-required" && (
              <button className="button button-primary" disabled={!ledger} onClick={() => void uploadDeviceRecords()}>
                Upload this device’s records to your account
              </button>
            )}
            {(cloudSync.state === "offline" || cloudSync.state === "error") && (
              <button className="button button-light" onClick={() => void storage.syncPending()}>Retry sync</button>
            )}
            {cloudSync.state === "conflict" && (
              <>
                <button className="button button-light" onClick={exportBackup}>Download device copy</button>
                <button className="button button-light" onClick={() => window.location.reload()}>Reload</button>
              </>
            )}
            {cloudSync.state === "synced" && storage.hasConflictCopy() && (
              <button className="button button-light" onClick={() => {
                const rawCopy = storage.getConflictCopy();
                if (!rawCopy) return;
                downloadFile(
                  new Blob([rawCopy], { type: "application/json" }),
                  `fundflox-unsynced-device-copy-${todayKey()}.json`,
                );
              }}>Download retained device copy</button>
            )}
          </div>

          {storageNotice && (
            <div className="notice notice-warning" role="status">
              <span>{storageNotice}</span>
              {storageStatus.state === "unsaved" && (
                <button className="button button-light" onClick={retryLatest}>Retry save</button>
              )}
              {snapshot.recoveryCandidate && canReplace && (
                <button className="button button-light" onClick={retryReplacement}>Retry restore</button>
              )}
              {rawValue !== null && (
                <button className="button button-light" onClick={exportRawStoredValue}>Export original stored data</button>
              )}
              {pendingUpload && (
                <button className="button button-light" onClick={exportOriginalUpload}>Export original upload</button>
              )}
              {storageStatus.state === "stale" && (
                <button className="button button-light" onClick={() => {
                  const reloadMessage = storageStatus.hasUnsavedChanges
                    ? "This reload discards this tab’s unsaved in-memory changes. Export them first if needed. Reload?"
                    : "Reload the latest stored ledger?";
                  if (window.confirm(reloadMessage)) window.location.reload();
                }}>Reload</button>
              )}
            </div>
          )}
          {(themeWarning || notice) && (
            <div className="notice notice-dismissible" role="status">
              <span>{themeWarning || notice}</span>
              <button aria-label="Dismiss message" onClick={() => { setNotice(""); setThemeWarning(""); }}>×</button>
            </div>
          )}
          {pendingUpload && (
            <div className="notice notice-warning" role="status">
              {pendingUploadStatus(pendingUpload)}
              {pendingUpload.state === "valid" && (
                <button className="button button-primary" onClick={restoreSelectedUpload}>Restore backup</button>
              )}
              {snapshot.recoveryCandidate && canReplace && (
                <button className="button button-light" onClick={retryReplacement}>Retry replacement</button>
              )}
              <button className="button button-light" onClick={exportOriginalUpload}>Export original upload</button>
              <button className="button button-light" onClick={discardPendingUpload}>Discard pending upload</button>
            </div>
          )}

          {page === "targets" ? (
            <TargetsWorkspace
              userId={userId}
              selectedDate={selectedDate}
              dailyExpectedKobo={ledger.dailySalesGoalKobo}
              sales={ledger.sales}
              waitingVoiceNotesCount={waitingVoiceNotesCount}
              onGoToVoiceNotes={() => setPage("voice")}
            />
          ) : page === "credits" ? (
            <CreditListPanel
              userId={userId}
              selectedDate={selectedDate}
              sales={ledger.sales}
              canWrite={canWrite}
              onConfirmFullPayment={confirmFullPayment}
              onUndoLastPayment={undoLastPayment}
              onOpenPartPayment={(saleId) => {
                const sale = ledger.sales.find((item) => item.id === saleId);
                if (sale) setPaymentTarget(sale);
                openEntry("payment");
              }}
            />
          ) : page === "voice" ? (
            <VoiceNotesPanel
              userId={userId}
              onWaitingCountChange={setWaitingVoiceNotesCount}
              onEnterSaleFromNote={(date) => {
                setNotePrefillDate(date);
                openEntry("sale");
              }}
            />
          ) : page === "sales" ? (
            <SalesWorkspace localMode={localMode} userId={userId} />
          ) : page === "plan" ? (
            <section className="plan-layout">
              <div className="panel settings-panel">
                <div className="panel-heading"><div><span className="eyebrow">YOUR BASELINE</span><h2>Shop setup</h2></div><span className="icon-tile">⚙</span></div>
                <p className="muted">Set only what you know today. Change these estimates as your costs and routine become clearer.</p>
                <form key={`${ledger.businessName}-${ledger.dailySalesGoalKobo}-${ledger.operatingWeekdays.join(",")}`} className="settings-form" onSubmit={updateSettings}>
                  <fieldset disabled={!canWrite}>
                    <label>Business or shop name<input name="businessName" placeholder="e.g. James Digital Centre" defaultValue={ledger.businessName} /></label>
                    <label>Daily sales goal <span className="field-note">Consider using 50%–60% of what is a normal daily income for your business, so that bad days will be rare.</span><MoneyInput name="dailyGoal" defaultValue={ledger.dailySalesGoalKobo} /></label>
                    <fieldset>
                      <legend>Usual operating days</legend>
                      <p className="field-note">Sunday is off by default. Change your usual schedule here.</p>
                      <div className="weekday-options">
                        {WEEKDAYS.map(({ value, label }) => <label key={value} className="weekday-option"><input type="checkbox" name={`weekday-${value}`} defaultChecked={ledger.operatingWeekdays.includes(value)} /><span>{label}</span></label>)}
                      </div>
                    </fieldset>
                    <button className="button button-primary" type="submit">Save shop plan</button>
                  </fieldset>
                </form>
                <div className="text-size-setting">
                  <label htmlFor="text-size">Text size</label>
                  <select
                    id="text-size"
                    value={textSize}
                    onChange={(event) => {
                      if (isTextSize(event.target.value)) setTextSize(event.target.value);
                    }}
                  >
                    <option value="small">Small — for young people mostly students</option>
                    <option value="normal">Normal — comfortable everyday reading</option>
                    <option value="large">Large — easier reading from the screen</option>
                    <option value="extra-large">Extra large</option>
                  </select>
                </div>
                <div className="worksphere-ai-setting">
                  <label htmlFor="worksphere-ai-enabled">WorkSphere AI</label>
                  <label className="worksphere-ai-toggle">
                    <input
                      id="worksphere-ai-enabled"
                      type="checkbox"
                      checked={workSphereAiEnabled}
                      disabled={userId === "device"}
                      onChange={(event) => setWorkSphereAiEnabled(event.target.checked)}
                    />
                    Use Gemini for conversational answers
                  </label>
                  <p className="field-note">
                    {userId === "device"
                      ? "AI answers require a signed-in account. Basic answers stay on this device."
                      : "Gemini receives summary totals only. Turn this off to keep answers on this device."}
                  </p>
                </div>
              </div>
              <div className="panel">
                <span className="eyebrow">HOW YOUR NUMBERS WORK</span><h2>Keep money movements distinct.</h2>
                <ul className="principle-list">
                  <Principle color="green" title="Sales are what you sold">Credit sales count as sales; what is not received stays in receivables.</Principle>
                  <Principle color="blue" title="Payments are cash collected">Record later customer payments against the original sale, not as new sales.</Principle>
                  <Principle color="orange" title="Expenses are costs incurred">Track the cost separately from how much you have paid so far.</Principle>
                  <Principle color="purple" title="Set-asides are planning">An amount allocated for rent or fuel is not an expense or payment.</Principle>
                </ul>
              </div>
              {!localMode && <DeleteRecords userId={userId} ledger={ledger} synced={cloudSync.state === "synced"} />}
            </section>
          ) : (
            <>
              {page === "overview" && (
                <>
                  <section className="metrics-grid" aria-label="Financial summary">
                    <MetricCard title="Sales recorded" amount={summary.salesKobo} detail={`${summary.saleCount} sale${summary.saleCount === 1 ? "" : "s"} in this period`} icon="↗" tone="green" />
                    <MetricCard title="Cash received" amount={summary.receivedKobo} detail="Customer payments received in this period" icon="↓" tone="blue" />
                    <MetricCard title="Expenses incurred" amount={summary.expensesKobo} detail={`${summary.expenseCount} expense${summary.expenseCount === 1 ? "" : "s"} recorded`} icon="↙" tone="orange" />
                    <MetricCard title="Set aside" amount={summary.allocationsKobo} detail="Planning only · not an expense" icon="◷" tone="purple" />
                  </section>
                  <section className="dashboard-grid">
                    <div className="panel goal-panel">
                      <div className="panel-heading"><div><span className="eyebrow">SALES GOAL</span><h2>{periodLabel(period, selectedDate)}</h2></div><span className="goal-amount">{formatNaira(summary.goalKobo)}</span></div>
                      {summary.goalKobo > 0 ? (
                        <>
                          <div className="goal-copy"><strong>{formatNaira(summary.salesKobo)}</strong><span>of {formatNaira(summary.goalKobo)} goal</span></div>
                          <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }} /></div>
                          <div className="goal-foot"><span>{Math.round((summary.salesKobo / summary.goalKobo) * 100)}% reached</span><span>{period === "day" ? "Sales goal · not profit" : `${summary.operatingDays} planned open days`}</span></div>
                          {period === "day" && (
                            <button className="schedule-toggle" disabled={!canWrite} onClick={toggleSelectedOpenDay}>
                              {summary.isOperatingDay ? "Mark this date as closed" : "Count this date as an open day"}
                            </button>
                          )}
                        </>
                      ) : (
                        <div className="empty-goal"><span className="goal-sun">☼</span><strong>No sales goal planned for this day</strong><p>This is not a regular open day. Record any sales, or count this one-off open day toward your goal.</p><button className="schedule-toggle" disabled={!canWrite} onClick={toggleSelectedOpenDay}>Count this date as an open day</button></div>
                      )}
                    </div>
                    <div className="panel position-panel">
                      <div className="panel-heading"><div><span className="eyebrow">STILL TO SETTLE</span><h2>Outstanding balances</h2></div><span className="icon-tile">≋</span></div>
                      <BalanceRow label="Customers owe" amount={summary.receivablesKobo} tone="green" />
                      <BalanceRow label="You owe on expenses" amount={summary.unpaidExpensesKobo} tone="orange" />
                      <div className="balance-note">Balances shown as of {dateLabel(periodEnd(period, selectedDate))}.</div>
                    </div>
                  </section>
                  <section className="bottom-grid">
                    <div className="panel category-panel">
                      <div className="panel-heading"><div><span className="eyebrow">COST BREAKDOWN</span><h2>Expenses by category</h2></div><span className="small-total">{formatNaira(summary.expensesKobo)}</span></div>
                      {summary.expenseShares.length ? (
                        <div className="category-list">
                          {summary.expenseShares.map((item) => (
                            <div className="category-row" key={item.category}>
                              <div className="category-meta"><strong>{item.category}</strong><span>{formatNaira(item.amountKobo)} · {item.percent === null ? "no sales to compare" : `${item.percent.toFixed(1)}% of sales`}</span></div>
                              <div className="category-track"><div style={{ width: `${Math.min(100, item.percent ?? 0)}%` }} /></div>
                            </div>
                          ))}
                          <p className="field-note">Share compares each category’s costs with sales in the selected period.</p>
                        </div>
                      ) : <EmptyState title="No expenses here yet" text="Add costs as they happen to see where your money goes." />}
                    </div>
                    <div className="panel quick-panel">
                      <div className="panel-heading"><div><span className="eyebrow">QUICK ENTRY</span><h2>What happened?</h2></div></div>
                      <div className="quick-actions">
                        <QuickAction icon="＋" title="Record a sale" text="Service, printing, training…" tone="green" onClick={() => openEntry("sale")} />
                        <QuickAction icon="−" title="Add an expense" text="Fuel, data, supplies…" tone="orange" onClick={() => openEntry("expense")} />
                        <QuickAction icon="↗" title="Set money aside" text="Plan for a future bill" tone="purple" onClick={() => openEntry("allocation")} />
                      </div>
                    </div>
                  </section>
                </>
              )}
              {page === "activity" && (
                <section className="panel activity-panel">
                  <div className="panel-heading"><div><span className="eyebrow">LEDGER</span><h2>Sales, costs & set-asides</h2></div><button className="button button-primary" disabled={!canWrite} onClick={() => openEntry("expense")}>＋ Add expense</button></div>
                  <div className="activity-tools">
                    <label className="search-field"><span>⌕</span><input aria-label="Search records" placeholder="Search descriptions or categories" value={filter} onChange={(event) => setFilter(event.target.value)} /></label>
                    <button className="button button-outline" disabled={!canWrite} onClick={() => openEntry("payment")}>Record payment</button>
                    <span className="result-count">{transactions.length} record{transactions.length === 1 ? "" : "s"}</span>
                  </div>
                  <div className="transaction-list">
                    {transactions.length ? transactions.map(({ kind, record }) => (
                      <TransactionRow
                        key={record.id}
                        kind={kind}
                        record={record}
                        onPayment={() => { setPaymentTarget(record as PaymentTarget); openEntry("payment"); }}
                        canWrite={canWrite}
                      />
                    )) : <EmptyState title="No records in this view" text="Start by recording a sale or expense. Your entries stay on this device." />}
                  </div>
                </section>
              )}
            </>
          )}

          {entryKind && (
            <EntryDialog
              kind={entryKind}
              selectedDate={notePrefillDate ?? selectedDate}
              ledger={ledger}
              paymentTarget={paymentTarget}
              error={entryError}
              canWrite={canWrite}
              onClose={() => { setEntryKind(null); setEntryError(""); setNotePrefillDate(null); }}
              onSubmit={saveEntry}
              onPaymentSubmit={savePayment}
              setError={setEntryError}
            />
          )}

          {!onboardingDismissed && !ledger.businessName.trim() && canWrite && (
            <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
              <section className="entry-modal">
                <div className="modal-heading">
                  <div>
                    <span className="eyebrow">WELCOME TO FUNDFLOX</span>
                    <h2 id="onboarding-title">Set up your business</h2>
                  </div>
                  <button
                    type="button"
                    className="close-button"
                    aria-label="Skip for now"
                    onClick={() => setOnboardingDismissed(true)}
                  >
                    ×
                  </button>
                </div>
                <form onSubmit={saveOnboarding}>
                  <label>
                    Name of your business
                    <input name="businessName" placeholder="e.g. James Digital Centre" required />
                  </label>
                  <label>
                    Daily expected income (₦)
                    <span className="field-note">
                      Consider using 50%–60% of what is a normal daily income for your business, so that bad days will be rare.
                    </span>
                    <MoneyInput name="dailyGoal" defaultValue={5_000_000} />
                  </label>
                  <fieldset>
                    <legend>Working days of the week</legend>
                    <div className="weekday-options">
                      {WEEKDAYS.map(({ value, label }) => (
                        <label key={value} className="weekday-option">
                          <input
                            type="checkbox"
                            name={`weekday-${value}`}
                            defaultChecked={value !== 0}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="modal-actions">
                    <button
                      type="button"
                      className="button button-light"
                      onClick={() => setOnboardingDismissed(true)}
                    >
                      Later
                    </button>
                    <button type="submit" className="button button-primary">
                      Enter dashboard →
                    </button>
                  </div>
                </form>
              </section>
            </div>
          )}

          <section className="records-tools">
            <div><strong>Keep your records safe</strong><span>Synced to your account when online. Keep a JSON backup too.</span></div>
            <div className="records-buttons">
              <button className="text-button" onClick={exportCsv}>Export CSV</button>
              <button className="text-button" onClick={() => fileInput.current?.click()}>Select backup</button>
              <input ref={fileInput} className="visually-hidden" type="file" accept="application/json,.json" onChange={selectBackup} />
            </div>
          </section>
          <footer className="app-footer"><span>FundFlox Shop Pilot</span><span>Account sync · Keep regular backups</span></footer>
        </div>
      </section>
      <VoiceRecordButton userId={userId} />
      <WorkSphereWidget
        ledger={ledger}
        period={period}
        selectedDate={selectedDate}
        aiEnabled={workSphereAiEnabled}
        aiAvailable={userId !== "device"}
        privacyNoticeSeen={workSpherePrivacyNoticeSeen}
        onAcknowledgePrivacyNotice={() => setWorkSpherePrivacyNoticeSeen(true)}
        onKeepBasicAnswers={() => setWorkSphereAiEnabled(false)}
      />
    </main>
  );
}

function WorkSphereWidget({
  ledger,
  period,
  selectedDate,
  aiEnabled,
  aiAvailable,
  privacyNoticeSeen,
  onAcknowledgePrivacyNotice,
  onKeepBasicAnswers,
}: {
  ledger: PilotLedgerData;
  period: LedgerPeriod;
  selectedDate: string;
  aiEnabled: boolean;
  aiAvailable: boolean;
  privacyNoticeSeen: boolean;
  onAcknowledgePrivacyNotice: () => void;
  onKeepBasicAnswers: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<WorkSphereMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Hi, I’m WorkSphere. I can explain your saved totals and help you explore your money plan. What would you like to know?",
    },
  ]);
  const [thinking, setThinking] = useState(false);
  const endOfMessages = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) endOfMessages.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, open]);

  const awaitingPrivacyNotice = aiEnabled && aiAvailable && !privacyNoticeSeen;
  const followTyping = useCallback(() => endOfMessages.current?.scrollIntoView({ block: "nearest" }), []);
  const ask = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || thinking || awaitingPrivacyNotice) return;
    setMessages((current) => [...current, { id: newId(), role: "user", text: trimmed }]);
    setQuestion("");
    setThinking(true);

    let reply: { answer: string; source: "gemini" | "basic" } = {
      answer: answerWorkSphere(trimmed, ledger, period, selectedDate),
      source: "basic",
    };
    if (aiEnabled && aiAvailable && privacyNoticeSeen && navigator.onLine) {
      try {
        const response = await fetch("/api/worksphere", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: trimmed, period, selectedDate }),
        });
        if (response.ok) {
          const value: unknown = await response.json();
          if (isWorkSphereReply(value)) reply = value;
        }
      } catch {
        // Network failures intentionally fall back to the local answer.
      }
    }

    setMessages((current) => [...current, {
      id: newId(),
      role: "assistant",
      text: reply.answer,
      source: reply.source,
    }]);
    setThinking(false);
  };

  return (
    <div className="worksphere-widget">
      {open && (
        <section className="worksphere-panel" role="dialog" aria-modal="false" aria-labelledby="worksphere-title">
          <header className="worksphere-header">
            <span className="worksphere-avatar" aria-hidden="true">W</span>
            <div><strong id="worksphere-title">WorkSphere</strong><small>{aiEnabled && aiAvailable ? "Gemini + basic answers" : "Basic answers"}</small></div>
            <button type="button" className="worksphere-close" aria-label="Close WorkSphere" onClick={() => setOpen(false)}>×</button>
          </header>
          <p className="worksphere-privacy">
            {aiEnabled && aiAvailable
              ? `Your question and summary totals for the selected ${period} go to Gemini. Individual records are not sent.`
              : "Basic answers use saved ledger figures on this device. Nothing is sent to an AI service."}
          </p>
          {awaitingPrivacyNotice && (
            <div className="worksphere-ai-notice" role="note">
              <p>WorkSphere AI sends your question and a summary of your totals (not individual records) to Google&apos;s Gemini service to answer.</p>
              <div>
                <button className="button button-primary" type="button" onClick={onAcknowledgePrivacyNotice}>Continue with AI</button>
                <button className="button button-light" type="button" onClick={onKeepBasicAnswers}>Use basic answers</button>
              </div>
            </div>
          )}
          <div className="worksphere-messages" role="log" aria-live="polite">
            {messages.map((message) => (
              <div key={message.id} className={`worksphere-message-group ${message.role}`}>
                {message.source === "basic" && <span className="worksphere-basic-label">Basic answers</span>}
                <p className={`worksphere-message ${message.role}`}>
                  {message.role === "user" ? message.text : <TypedText id={message.id} text={message.text} onType={followTyping} />}
                </p>
              </div>
            ))}
            {thinking && <p className="worksphere-thinking" role="status"><span className="typing-dots" aria-hidden="true"><i /><i /><i /></span> WorkSphere is typing</p>}
            <div ref={endOfMessages} />
          </div>
          <div className="worksphere-prompts" aria-label="Suggested questions">
            {["How much did I sell?", "What do customers owe?", "How much did I spend?"].map((prompt) => (
              <button type="button" key={prompt} disabled={thinking || awaitingPrivacyNotice} onClick={() => void ask(prompt)}>{prompt}</button>
            ))}
          </div>
          <form className="worksphere-form" onSubmit={(event) => { event.preventDefault(); void ask(question); }}>
            <label className="visually-hidden" htmlFor="worksphere-question">Ask WorkSphere about your ledger</label>
            <input
              id="worksphere-question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ask about your records…"
              autoComplete="off"
              disabled={thinking || awaitingPrivacyNotice}
            />
            <button className="button button-primary" type="submit" disabled={!question.trim() || thinking || awaitingPrivacyNotice}>Ask</button>
          </form>
        </section>
      )}
      <button
        className="worksphere-launcher"
        type="button"
        aria-label={open ? "Close WorkSphere" : "Ask WorkSphere about your records"}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      ><span aria-hidden="true">✦</span> WorkSphere</button>
    </div>
  );
}

function EntryDialog({
  kind,
  selectedDate,
  ledger,
  paymentTarget,
  error,
  canWrite,
  onClose,
  onSubmit,
  onPaymentSubmit,
  setError,
}: {
  kind: EntryKind;
  selectedDate: string;
  ledger: PilotLedgerData;
  paymentTarget: PaymentTarget | null;
  error: string;
  canWrite: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onPaymentSubmit: (form: FormData, target: PaymentTarget) => string | null;
  setError: (value: string) => void;
}) {
  const [selectedTargetId, setSelectedTargetId] = useState(paymentTarget?.id ?? "");
  const [paymentStatus, setPaymentStatus] = useState<InitialPaymentChoice>("full");
  const title = kind === "sale" ? "Record a sale" : kind === "expense" ? "Record an expense" : kind === "allocation" ? "Set money aside" : "Record a payment";
  const targets: PaymentTarget[] = [
    ...ledger.sales.filter((sale) => outstandingSaleKobo(sale) > 0),
    ...ledger.expenses.filter((expense) => expense.amountKobo - sumPayments(expense.payments) > 0),
  ];
  const selectedTarget =
    targets.find((target) => target.id === selectedTargetId) ??
    targets.find((target) => target.id === paymentTarget?.id) ??
    targets[0] ??
    null;
  const paymentOutstanding = selectedTarget
    ? "totalKobo" in selectedTarget
      ? outstandingSaleKobo(selectedTarget)
      : selectedTarget.amountKobo - sumPayments(selectedTarget.payments)
    : 0;

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="entry-modal" role="dialog" aria-modal="true" aria-labelledby="entry-title">
        <div className="modal-heading"><div><span className="eyebrow">DAILY BOOKKEEPING</span><h2 id="entry-title">{title}</h2></div><button className="close-button" aria-label="Close" onClick={onClose}>×</button></div>
        {kind === "payment" ? (
          <form onSubmit={(event) => {
            event.preventDefault();
            if (!selectedTarget) return setError("Choose a sale or expense with an outstanding balance.");
            const message = onPaymentSubmit(new FormData(event.currentTarget), selectedTarget);
            if (message) setError(message);
            else onClose();
          }}>
            <fieldset disabled={!canWrite}>
            {selectedTarget ? (
              <>
                <label>Sale or expense<select value={selectedTarget.id} onChange={(event) => setSelectedTargetId(event.target.value)}>
                  {targets.map((target) => {
                    const isSale = "totalKobo" in target;
                    const due = isSale ? outstandingSaleKobo(target) : target.amountKobo - sumPayments(target.payments);
                    return <option key={target.id} value={target.id}>{isSale ? "Customer owes" : "Expense due"} · {target.description} · {formatNaira(due)}</option>;
                  })}
                </select></label>
                <p className="balance-note">{("totalKobo" in selectedTarget) ? "Customer payment for" : "Expense payment for"} <strong>{selectedTarget.description}</strong>. Remaining: <strong>{formatNaira(paymentOutstanding)}</strong>.</p>
                <label>Payment date<input name="date" type="date" required defaultValue={selectedDate} /></label>
                <label>Amount<input name="amount" inputMode="decimal" placeholder="e.g. 2,500" required /></label>
                <label>Payment method<select name="method" defaultValue="cash"><PaymentMethodOptions /></select></label>
              </>
            ) : <EmptyState title="Nothing to settle" text="All recorded sales and expenses are fully paid." />}
            </fieldset>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="modal-actions"><button type="button" className="button button-light" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={!selectedTarget || !canWrite}>Save payment</button></div>
          </form>
        ) : (
          <form onSubmit={onSubmit}>
            <fieldset disabled={!canWrite}>
            <label>{kind === "allocation" ? "Set-aside date" : "Date"}<input name="date" type="date" required defaultValue={selectedDate} /></label>
            {kind === "allocation" ? (
              <label>What are you planning for?<input name="category" placeholder="e.g. Rent, router, new printer" required /></label>
            ) : (
              <>
                <label>Description<input name="description" placeholder={kind === "sale" ? "e.g. 2 banner designs" : "e.g. Generator fuel"} required /></label>
                <label>Category<select name="category" defaultValue=""><option value="" disabled>Select a category</option>{(kind === "sale" ? DEFAULT_SALE_CATEGORIES : DEFAULT_EXPENSE_CATEGORIES).map((category) => <option key={category}>{category}</option>)}<option value="Custom">Custom / other</option></select></label>
              </>
            )}
            <label>Amount (₦)<input name="amount" inputMode="decimal" placeholder="e.g. 5,000" required /></label>
            {kind !== "allocation" && (
              <>
                <fieldset className="payment-choice-group">
                  <legend>{kind === "sale" ? "Did the customer pay?" : "Did you pay for this?"}</legend>
                  <label className={`payment-choice ${paymentStatus === "full" ? "selected" : ""}`}><input type="radio" name="paymentStatus" value="full" checked={paymentStatus === "full"} onChange={() => { setPaymentStatus("full"); setError(""); }} />Paid in full</label>
                  <label className={`payment-choice ${paymentStatus === "part" ? "selected" : ""}`}><input type="radio" name="paymentStatus" value="part" checked={paymentStatus === "part"} onChange={() => { setPaymentStatus("part"); setError(""); }} />Paid part</label>
                  <label className={`payment-choice ${paymentStatus === "unpaid" ? "selected" : ""}`}><input type="radio" name="paymentStatus" value="unpaid" checked={paymentStatus === "unpaid"} onChange={() => { setPaymentStatus("unpaid"); setError(""); }} />{kind === "sale" ? "Not paid yet" : "Not paid yet (I owe)"}</label>
                </fieldset>
                {paymentStatus === "part" && (
                  <>
                    <label>
                      {kind === "sale" ? "How much did they pay now? (₦)" : "How much did you pay now? (₦)"}
                      <input name="initialPayment" inputMode="decimal" placeholder="e.g. 3,000" aria-describedby="initial-payment-hint" />
                    </label>
                    <p id="initial-payment-hint" className="form-hint">
                      {kind === "sale"
                        ? "The rest will show as money the customer owes you."
                        : "The rest will show as money you still owe."}
                    </p>
                  </>
                )}
                {paymentStatus !== "unpaid" && <label>Payment method<select name="method" defaultValue="cash"><PaymentMethodOptions /></select></label>}
              </>
            )}
            {error && <p className="form-error" role="alert">{error}</p>}
            {kind === "allocation" && <p className="form-hint">Planning only: this is not counted as an expense or cash payment.</p>}
            </fieldset>
            <div className="modal-actions"><button type="button" className="button button-light" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={!canWrite}>Save {kind === "sale" ? "sale" : kind === "expense" ? "expense" : "set-aside"}</button></div>
          </form>
        )}
      </section>
    </div>
  );
}

function TransactionRow({
  kind,
  record,
  onPayment,
  canWrite,
}: {
  kind: "sale" | "expense" | "allocation";
  record: LedgerSale | LedgerExpense | LedgerAllocation;
  onPayment: () => void;
  canWrite: boolean;
}) {
  const isSale = kind === "sale";
  const isExpense = kind === "expense";
  const amount = isSale ? (record as LedgerSale).totalKobo : isExpense ? (record as LedgerExpense).amountKobo : (record as LedgerAllocation).amountKobo;
  const paid = isSale || isExpense ? sumPayments((record as LedgerSale | LedgerExpense).payments) : 0;
  const outstanding = amount - paid;
  const description = "description" in record ? record.description : record.purpose;
  const category = "category" in record ? record.category : "Planning";
  const label = isSale ? "Sale" : isExpense ? "Expense" : "Set-aside";

  return (
    <article className="transaction-row">
      <span className={`transaction-icon ${kind}`}>{isSale ? "↗" : isExpense ? "−" : "↗"}</span>
      <div className="transaction-main"><div><strong>{description}</strong><span className={`type-pill ${kind}`}>{label}</span></div><p>{category} · {dateLabel(record.date)}</p></div>
      <div className="transaction-amount"><strong className={kind}>{isExpense ? "−" : kind === "sale" ? "+" : ""}{formatNaira(amount)}</strong><span>{kind === "allocation" ? "planning only" : isSale ? `${formatNaira(paid)} received · ${formatNaira(outstanding)} due` : `${formatNaira(paid)} paid · ${formatNaira(outstanding)} due`}</span></div>
      {canWrite && outstanding > 0 && kind !== "allocation" && <button className="text-button payment-link" onClick={onPayment}>{isSale ? "Add payment" : "Pay expense"}</button>}
    </article>
  );
}

function MetricCard({ title, amount, detail, icon, tone }: { title: string; amount: number; detail: string; icon: string; tone: string }) {
  return <article className="metric-card"><div className="metric-top"><span>{title}</span><span className={`metric-icon ${tone}`}>{icon}</span></div><strong>{formatNaira(amount)}</strong><p>{detail}</p></article>;
}

function BalanceRow({ label, amount, tone }: { label: string; amount: number; tone: string }) {
  return <div className="balance-row"><span><i className={`principle-dot ${tone}`} />{label}</span><strong>{formatNaira(amount)}</strong></div>;
}

function QuickAction({ icon, title, text, tone, onClick }: { icon: string; title: string; text: string; tone: string; onClick: () => void }) {
  return <button className="quick-action" onClick={onClick}><span className={`quick-icon ${tone}`}>{icon}</span><span><strong>{title}</strong><small>{text}</small></span><b>›</b></button>;
}

function NavButton({ active, icon, onClick, children }: { active: boolean; icon: string; onClick: () => void; children: React.ReactNode }) {
  return <button className={`nav-button ${active ? "active" : ""}`} onClick={onClick}><span>{icon}</span>{children}</button>;
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return <div className="empty-state"><span className="empty-symbol">＋</span><strong>{title}</strong><p>{text}</p></div>;
}

function Principle({ color, title, children }: { color: string; title: string; children: string }) {
  return <li><span className={`principle-dot ${color}`} /><div><strong>{title}</strong><p>{children}</p></div></li>;
}

function MoneyInput({ name, defaultValue }: { name: string; defaultValue: number }) {
  return <input name={name} inputMode="decimal" defaultValue={(defaultValue / 100).toFixed(2)} required />;
}

function PaymentMethodOptions() {
  return <><option value="cash">Cash</option><option value="transfer">Transfer</option><option value="pos">POS</option><option value="other">Other</option></>;
}
