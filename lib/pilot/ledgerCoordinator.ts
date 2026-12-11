import { LedgerData, validateLedgerData } from "./ledger";
import { LedgerDataV2, migrateV1LedgerToV2, validateLedgerDataV2 } from "./ledgerV2";
import {
  classifyStoredLedger,
  PilotLedgerData,
  PILOT_LEDGER_STORAGE_KEY,
  PilotLedgerStorage,
} from "./storage";

export const MAX_LEDGER_ID_CANDIDATES = 10;

export type PilotWriterAccess =
  | { state: "acquiring" }
  | { state: "owner" }
  | { state: "read-only"; reason: string };

export type PilotStorageStatus =
  | { state: "loading" }
  | {
      state: "new" | "saved" | "unsaved";
      ledger: PilotLedgerData;
      revision: number;
      persistedRevision: number | null;
      reason?: string;
    }
  | { state: "corrupted"; rawValue: string; reason: string }
  | { state: "compatibility-review"; rawValue: string; paths: readonly string[] }
  | { state: "unsupported-version"; rawValue: string; version: unknown }
  | { state: "unavailable"; reason: string }
  | {
      state: "stale";
      ledger: PilotLedgerData | null;
      protectedRawValue: string | null;
      revision: number | null;
      persistedRevision: number | null;
      hasUnsavedChanges: boolean;
      externalRawValue: string | null;
    }
  | { state: "restoring"; previous: PilotStorageStatus; candidate: PilotLedgerData };

export interface PilotCoordinatorSnapshot {
  readonly storage: PilotStorageStatus;
  readonly writerAccess: PilotWriterAccess;
  readonly operationError: string | null;
  readonly recoveryCandidate: PilotLedgerData | null;
}

export type LedgerIdKind = "sale" | "expense" | "allocation" | "payment";
export type LedgerIdAllocator = (kind: LedgerIdKind) => string;
export type LedgerMutator = (
  ledger: PilotLedgerData,
  allocateId: LedgerIdAllocator,
) => unknown;

export type CoordinatorResult =
  | { ok: true }
  | { ok: false; error: string };

type Listener = () => void;
type IdCandidateGenerator = () => string;

const initialSnapshot: PilotCoordinatorSnapshot = deepFreeze({
  storage: { state: "loading" as const },
  writerAccess: { state: "acquiring" as const },
  operationError: null,
  recoveryCandidate: null,
});

export class PilotLedgerCoordinator {
  private snapshot: PilotCoordinatorSnapshot = initialSnapshot;
  private baseline: string | null | undefined;
  private readonly listeners = new Set<Listener>();

  constructor(
    private readonly storage: PilotLedgerStorage,
    private readonly generateIdCandidate: IdCandidateGenerator = defaultIdCandidate,
  ) {}

  getSnapshot = (): PilotCoordinatorSnapshot => this.snapshot;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  setWriterAccess(writerAccess: PilotWriterAccess): void {
    this.updateSnapshot({ writerAccess });
  }

  initialize(): void {
    let rawValue: string | null;
    try {
      rawValue = this.storage.getItem(PILOT_LEDGER_STORAGE_KEY);
    } catch (error) {
      this.baseline = undefined;
      this.updateSnapshot({
        storage: {
          state: "unavailable",
          reason: errorMessage(error, "Browser storage is unavailable."),
        },
        operationError: null,
        recoveryCandidate: null,
      });
      return;
    }

    this.baseline = rawValue;
    const result = classifyStoredLedger(rawValue);
    switch (result.kind) {
      case "new":
        this.updateSnapshot({
          storage: {
            state: "new",
            ledger: result.ledger,
            revision: 0,
            persistedRevision: null,
          },
          operationError: null,
          recoveryCandidate: null,
        });
        return;
      case "saved":
        this.updateSnapshot({
          storage: {
            state: "saved",
            ledger: result.ledger,
            revision: 0,
            persistedRevision: 0,
          },
          operationError: null,
          recoveryCandidate: null,
        });
        return;
      case "corrupted":
        this.updateSnapshot({
          storage: { state: "corrupted", rawValue: result.rawValue, reason: result.reason },
          operationError: null,
          recoveryCandidate: null,
        });
        return;
      case "compatibility-review":
        this.updateSnapshot({
          storage: {
            state: "compatibility-review",
            rawValue: result.rawValue,
            paths: result.paths,
          },
          operationError: null,
          recoveryCandidate: null,
        });
        return;
      case "unsupported-version":
        this.updateSnapshot({
          storage: {
            state: "unsupported-version",
            rawValue: result.rawValue,
            version: result.version,
          },
          operationError: null,
          recoveryCandidate: null,
        });
    }
  }

  commit(mutator: LedgerMutator): CoordinatorResult {
    const current = this.snapshot.storage;
    if (
      this.snapshot.writerAccess.state !== "owner" ||
      (current.state !== "new" && current.state !== "saved" && current.state !== "unsaved")
    ) {
      return this.fail("Ledger changes are blocked until storage is writable.");
    }

    if (!this.matchesBaseline()) return { ok: false, error: this.snapshot.operationError ?? "Ledger storage changed." };

    let candidate: PilotLedgerData;
    try {
      const allocateId = this.createIdAllocator(current.ledger);
      const mutationBase =
        current.ledger.version === 1
          ? validateLedgerData(current.ledger)
          : validateLedgerDataV2(current.ledger);
      const mutated = mutator(mutationBase, allocateId);
      if (!isRecord(mutated) || (mutated.version !== 1 && mutated.version !== 2)) {
        throw new Error("The ledger mutation did not return a supported ledger.");
      }
      if (mutated.version !== current.ledger.version) {
        throw new Error("Ledger mutations cannot change the ledger schema version.");
      }
      candidate = mutated.version === 1
        ? validateLedgerData(mutated)
        : validateLedgerDataV2(mutated);
    } catch (error) {
      return {
        ok: false,
        error: errorMessage(error, "The ledger change could not be validated."),
      };
    }

    const revision = current.revision + 1;
    const serialized = JSON.stringify(candidate);
    this.snapshot = deepFreeze({
      ...this.snapshot,
      storage: {
        state: "unsaved",
        ledger: candidate,
        revision,
        persistedRevision: current.persistedRevision,
        reason: "Saving this change failed.",
      },
      operationError: null,
    });

    try {
      this.storage.setItem(PILOT_LEDGER_STORAGE_KEY, serialized);
    } catch (error) {
      const reason = errorMessage(error, "Storage rejected this change.");
      this.snapshot = deepFreeze({
        ...this.snapshot,
        storage: {
          state: "unsaved",
          ledger: candidate,
          revision,
          persistedRevision: current.persistedRevision,
          reason,
        },
        operationError: reason,
      });
      this.publish();
      return { ok: false, error: reason };
    }

    this.baseline = serialized;
    this.snapshot = deepFreeze({
      ...this.snapshot,
      storage: {
        state: "saved",
        ledger: candidate,
        revision,
        persistedRevision: revision,
      },
      operationError: null,
    });
    this.publish();
    return { ok: true };
  }

  retryLatest(): CoordinatorResult {
    const current = this.snapshot.storage;
    if (this.snapshot.writerAccess.state !== "owner" || current.state !== "unsaved") {
      return this.fail("There are no writable unsaved ledger changes to retry.");
    }
    if (!this.matchesBaseline()) return { ok: false, error: this.snapshot.operationError ?? "Ledger storage changed." };

    const serialized = JSON.stringify(current.ledger);
    try {
      this.storage.setItem(PILOT_LEDGER_STORAGE_KEY, serialized);
    } catch (error) {
      const reason = errorMessage(error, "Storage rejected the retry.");
      this.updateSnapshot({
        storage: { ...current, reason },
        operationError: reason,
      });
      return { ok: false, error: reason };
    }

    this.baseline = serialized;
    this.updateSnapshot({
      storage: {
        state: "saved",
        ledger: current.ledger,
        revision: current.revision,
        persistedRevision: current.revision,
      },
      operationError: null,
    });
    return { ok: true };
  }

  migrateV1ToV2(verifiedV1Value?: unknown): CoordinatorResult {
    if (this.snapshot.writerAccess.state !== "owner") {
      return this.fail("A writable browser lock is required to migrate the ledger.");
    }
    const current = this.snapshot.storage;
    if (
      current.state !== "new" &&
      current.state !== "saved" &&
      current.state !== "unsaved"
    ) {
      return this.fail("Only an active v1 or v2 ledger can be migrated.");
    }
    if (current.ledger.version !== 1) {
      return this.fail("The active ledger is already version 2.");
    }
    if (current.state === "unsaved") {
      return this.fail("Save or discard unsaved changes before migration.");
    }
    if (!this.matchesBaseline()) {
      return { ok: false, error: this.snapshot.operationError ?? "Ledger storage changed." };
    }

    let source: LedgerData;
    try {
      source = verifiedV1Value === undefined
        ? validateLedgerData(current.ledger)
        : validateLedgerData(verifiedV1Value);
    } catch (error) {
      return this.fail(errorMessage(error, "The verified v1 backup is invalid."));
    }

    if (verifiedV1Value !== undefined) {
      const activeSerialized = JSON.stringify(current.ledger);
      const verifiedSerialized = JSON.stringify(source);
      if (activeSerialized !== verifiedSerialized) {
        return this.fail("The verified v1 backup does not match the active ledger.");
      }
    }

    let candidate: LedgerDataV2;
    try {
      candidate = migrateV1LedgerToV2(source);
    } catch (error) {
      return this.fail(errorMessage(error, "The v1 ledger could not be migrated."));
    }
    return this.persistReplacement(candidate);
  }

  replace(candidateValue: unknown): CoordinatorResult {
    if (this.snapshot.writerAccess.state !== "owner") {
      return this.fail("A writable browser lock is required to restore a ledger.");
    }
    if (
      this.snapshot.storage.state === "loading" ||
      this.snapshot.storage.state === "unavailable" ||
      this.snapshot.storage.state === "stale" ||
      this.snapshot.storage.state === "restoring"
    ) {
      return this.fail("Storage must be classified before replacing the ledger.");
    }

    let candidate: PilotLedgerData;
    try {
      if (isRecord(candidateValue) && candidateValue.version === 2) {
        candidate = validateLedgerDataV2(candidateValue);
      } else {
        candidate = validateLedgerData(candidateValue);
      }
    } catch (error) {
      return this.fail(errorMessage(error, "The replacement ledger is invalid."));
    }
    this.snapshot = deepFreeze({ ...this.snapshot, recoveryCandidate: candidate, operationError: null });
    return this.persistReplacement(candidate);
  }

  retryReplacement(): CoordinatorResult {
    const candidate = this.snapshot.recoveryCandidate;
    if (!candidate || this.snapshot.writerAccess.state !== "owner") {
      return this.fail("There is no writable recovery candidate to retry.");
    }
    return this.persistReplacement(candidate);
  }

  discardRecoveryCandidate(): void {
    if (!this.snapshot.recoveryCandidate) return;
    this.updateSnapshot({ recoveryCandidate: null, operationError: null });
  }

  markStale(externalRawValue: string | null): void {
    const current = this.snapshot.storage;
    if (current.state === "stale") return;
    const active = this.activeDetails(current);
    this.updateSnapshot({
      storage: {
        state: "stale",
        ledger: active.ledger,
        protectedRawValue: this.protectedRaw(current),
        revision: active.revision,
        persistedRevision: active.persistedRevision,
        hasUnsavedChanges:
          current.state === "unsaved" ||
          (active.revision !== null &&
            active.persistedRevision !== null &&
            active.revision !== active.persistedRevision),
        externalRawValue,
      },
      operationError: "Ledger storage changed outside this tab. Export local changes before recovery.",
    });
  }

  private persistReplacement(candidate: PilotLedgerData): CoordinatorResult {
    const previous = this.snapshot.storage;
    if (!this.matchesBaseline()) {
      return {
        ok: false,
        error: this.snapshot.operationError ?? "Ledger storage changed.",
      };
    }

    this.snapshot = deepFreeze({
      ...this.snapshot,
      storage: { state: "restoring", previous, candidate },
      recoveryCandidate: candidate,
      operationError: null,
    });
    const serialized = JSON.stringify(candidate);
    try {
      this.storage.setItem(PILOT_LEDGER_STORAGE_KEY, serialized);
    } catch (error) {
      const reason = errorMessage(error, "The replacement could not be saved.");
      this.snapshot = deepFreeze({
        ...this.snapshot,
        storage: previous,
        recoveryCandidate: candidate,
        operationError: reason,
      });
      this.publish();
      return { ok: false, error: reason };
    }

    const current = this.activeDetails(previous);
    const revision = (current.revision ?? 0) + 1;
    this.baseline = serialized;
    this.snapshot = deepFreeze({
      ...this.snapshot,
      storage: {
        state: "saved",
        ledger: candidate,
        revision,
        persistedRevision: revision,
      },
      recoveryCandidate: null,
      operationError: null,
    });
    this.publish();
    return { ok: true };
  }

  private matchesBaseline(): boolean {
    if (this.baseline === undefined) {
      this.setOperationError("Storage has not been successfully read; retry the storage check first.");
      return false;
    }
    let currentValue: string | null;
    try {
      currentValue = this.storage.getItem(PILOT_LEDGER_STORAGE_KEY);
    } catch (error) {
      this.setOperationError(errorMessage(error, "The storage check failed."));
      return false;
    }
    if (currentValue !== this.baseline) {
      this.markStale(currentValue);
      return false;
    }
    return true;
  }

  private createIdAllocator(ledger: PilotLedgerData): LedgerIdAllocator {
    const usedIds = new Set<string>();
    for (const sale of ledger.sales) {
      usedIds.add(sale.id);
      for (const payment of sale.payments) usedIds.add(payment.id);
    }
    for (const expense of ledger.expenses) {
      usedIds.add(expense.id);
      for (const payment of expense.payments) usedIds.add(payment.id);
    }
    for (const allocation of ledger.allocations) usedIds.add(allocation.id);

    return () => {
      for (let attempt = 0; attempt < MAX_LEDGER_ID_CANDIDATES; attempt += 1) {
        const candidate = this.generateIdCandidate();
        if (typeof candidate === "string" && candidate.length > 0 && !usedIds.has(candidate)) {
          usedIds.add(candidate);
          return candidate;
        }
      }
      throw new Error(`Could not allocate a unique ledger ID after ${MAX_LEDGER_ID_CANDIDATES} candidates.`);
    };
  }

  private activeDetails(status: PilotStorageStatus): {
    ledger: PilotLedgerData | null;
    revision: number | null;
    persistedRevision: number | null;
  } {
    if (status.state === "new" || status.state === "saved" || status.state === "unsaved") {
      return {
        ledger: status.ledger,
        revision: status.revision,
        persistedRevision: status.persistedRevision,
      };
    }
    if (status.state === "stale") {
      return {
        ledger: status.ledger,
        revision: status.revision,
        persistedRevision: status.persistedRevision,
      };
    }
    return { ledger: null, revision: null, persistedRevision: null };
  }

  private protectedRaw(status: PilotStorageStatus): string | null {
    switch (status.state) {
      case "corrupted":
      case "compatibility-review":
      case "unsupported-version":
        return status.rawValue;
      case "stale":
        return status.protectedRawValue;
      default:
        return null;
    }
  }

  private fail(error: string): CoordinatorResult {
    this.setOperationError(error);
    return { ok: false, error };
  }

  private setOperationError(operationError: string): void {
    this.updateSnapshot({ operationError });
  }

  private updateSnapshot(
    update: Partial<PilotCoordinatorSnapshot>,
  ): void {
    this.snapshot = deepFreeze({ ...this.snapshot, ...update });
    this.publish();
  }

  private publish(): void {
    for (const listener of this.listeners) listener();
  }
}

function defaultIdCandidate(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  for (const key of Reflect.ownKeys(value)) {
    deepFreeze(Reflect.get(value, key));
  }
  return Object.freeze(value);
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
