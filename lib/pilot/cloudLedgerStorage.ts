import {
  BrowserPilotLedgerStorage,
  classifyStoredLedger,
  PILOT_LEDGER_STORAGE_KEY,
  PilotLedgerData,
} from "./storage";
import { LedgerStore } from "./ledgerStore";

export type CloudSyncSnapshot =
  | { state: "checking" }
  | { state: "ready" }
  | { state: "import-required" }
  | { state: "device-saved" }
  | { state: "syncing" }
  | { state: "synced" }
  | { state: "offline" }
  | { state: "error"; message: string }
  | { state: "conflict" };

interface SyncMetadata {
  version: number | null;
  pending: boolean;
  importRequired: boolean;
  conflictCopy: boolean;
}

const EMPTY_METADATA: SyncMetadata = {
  version: null,
  pending: false,
  importRequired: false,
  conflictCopy: false,
};

export class CloudLedgerStorage extends BrowserPilotLedgerStorage {
  private bootstrapped = false;
  private metadata = { ...EMPTY_METADATA };
  private snapshot: CloudSyncSnapshot = { state: "checking" };
  private readonly listeners = new Set<() => void>();
  private syncTask: Promise<void> | null = null;
  private conflict = false;
  private readonly accountLedgerKey: string;
  private readonly conflictLedgerKey: string;
  private readonly metadataKey: string;

  constructor(
    getStorage: () => Storage,
    private readonly userId: string,
    private readonly cloudLedger: PilotLedgerData | null,
    private readonly cloudVersion: number | null,
    private readonly cloudStore: LedgerStore,
    private readonly initialSyncError: string | null = null,
  ) {
    super(getStorage);
    this.accountLedgerKey = `${PILOT_LEDGER_STORAGE_KEY}.account.${userId}`;
    this.conflictLedgerKey = `${this.accountLedgerKey}.conflict`;
    this.metadataKey = `${PILOT_LEDGER_STORAGE_KEY}.sync.${userId}`;
  }

  getSnapshot = (): CloudSyncSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  requiresImport(): boolean {
    return this.metadata.importRequired;
  }

  hasConflictCopy(): boolean {
    return this.metadata.conflictCopy;
  }

  getConflictCopy(): string | null {
    this.bootstrap();
    return super.getItem(this.conflictLedgerKey);
  }

  override getItem(key: string): string | null {
    if (key !== PILOT_LEDGER_STORAGE_KEY) return super.getItem(key);
    this.bootstrap();
    return super.getItem(this.accountLedgerKey);
  }

  override setItem(key: string, value: string): void {
    if (key !== PILOT_LEDGER_STORAGE_KEY) {
      super.setItem(key, value);
      return;
    }
    this.bootstrap();
    const checked = classifyStoredLedger(value);
    if (checked.kind !== "saved") {
      throw new Error("The ledger change is not valid and was not saved.");
    }
    super.setItem(this.accountLedgerKey, JSON.stringify(checked.ledger));
    this.metadata.pending = !this.metadata.importRequired;
    this.persistMetadata();
    this.setSnapshot(
      this.metadata.importRequired
        ? { state: "import-required" }
        : { state: "device-saved" },
    );
    if (this.metadata.pending) void this.syncPending();
  }

  async importLocalLedger(ledgerValue: unknown): Promise<string | null> {
    this.bootstrap();
    if (this.initialSyncError) return this.initialSyncError;
    if (!this.metadata.importRequired) return "There are no device records waiting to upload.";
    const checked = classifyStoredLedger(JSON.stringify(ledgerValue));
    if (checked.kind !== "saved") throw new Error("The device ledger could not be validated.");
    super.setItem(this.accountLedgerKey, JSON.stringify(checked.ledger));
    this.metadata = { version: null, pending: true, importRequired: false, conflictCopy: false };
    this.persistMetadata();
    this.setSnapshot({ state: "device-saved" });
    await this.syncPending();
    if (this.snapshot.state === "conflict") return "Updated on another device, reload.";
    if (this.snapshot.state === "error") return this.snapshot.message;
    if (this.snapshot.state === "offline") return "Saved on this device. It will upload when you’re online.";
    return null;
  }

  async syncPending(): Promise<void> {
    this.bootstrap();
    if (this.initialSyncError) {
      this.setSnapshot({ state: "error", message: this.initialSyncError });
      return;
    }
    if (this.syncTask) return this.syncTask;
    if (this.conflict || this.metadata.importRequired || !this.metadata.pending) return;
    if (isBrowserOffline()) {
      this.setSnapshot({ state: "offline" });
      return;
    }

    this.syncTask = this.runSyncQueue().catch(() => {
      this.setSnapshot({ state: "error", message: "Could not sync yet. Your records are saved on this device." });
    }).finally(() => {
      this.syncTask = null;
    });
    return this.syncTask;
  }

  private bootstrap(): void {
    if (this.bootstrapped) return;
    const storage = this.getStorageAreaForRead();
    const savedMetadata = storage.getItem(this.metadataKey);
    if (savedMetadata !== null) {
      const parsed: unknown = JSON.parse(savedMetadata);
      if (!isSyncMetadata(parsed)) throw new Error("Saved sync information is invalid.");
      this.metadata = { ...EMPTY_METADATA, ...parsed };
    }

    const accountValue = storage.getItem(this.accountLedgerKey);
    if (this.metadata.conflictCopy && this.cloudLedger) {
      const checked = classifyStoredLedger(JSON.stringify(this.cloudLedger));
      if (checked.kind !== "saved") throw new Error("The account ledger could not be validated.");
      super.setItem(this.accountLedgerKey, JSON.stringify(checked.ledger));
      this.metadata = {
        version: this.cloudVersion,
        pending: false,
        importRequired: false,
        conflictCopy: true,
      };
      this.persistMetadata();
      this.setSnapshot({ state: "synced" });
      this.bootstrapped = true;
      return;
    }

    if (
      accountValue !== null &&
      (this.metadata.pending || this.metadata.importRequired || this.metadata.version === null)
    ) {
      if (this.metadata.version === null && this.cloudLedger && !this.metadata.pending) {
        this.metadata.importRequired = true;
        this.persistMetadata();
      }
      this.setSnapshot(
        this.initialSyncError
          ? { state: "error", message: this.initialSyncError }
          : this.metadata.importRequired
            ? { state: "import-required" }
            : { state: "device-saved" },
      );
      this.bootstrapped = true;
      if (this.metadata.pending && !this.metadata.importRequired) void this.syncPending();
      return;
    }

    if (this.cloudLedger) {
      const checked = classifyStoredLedger(JSON.stringify(this.cloudLedger));
      if (checked.kind !== "saved") throw new Error("The account ledger could not be validated.");
      super.setItem(this.accountLedgerKey, JSON.stringify(checked.ledger));
      this.metadata = {
        version: this.cloudVersion,
        pending: false,
        importRequired: false,
        conflictCopy: false,
      };
      this.persistMetadata();
      this.setSnapshot({ state: "synced" });
      this.bootstrapped = true;
      return;
    }

    if (accountValue !== null) {
      if (this.metadata.version === null) this.metadata.importRequired = true;
      this.setSnapshot(this.metadata.importRequired ? { state: "import-required" } : { state: "synced" });
      this.bootstrapped = true;
      return;
    }

    const legacyValue = storage.getItem(PILOT_LEDGER_STORAGE_KEY);
    if (legacyValue !== null) {
      const checked = classifyStoredLedger(legacyValue);
      if (checked.kind !== "saved") {
        super.setItem(this.accountLedgerKey, legacyValue);
      } else {
        super.setItem(this.accountLedgerKey, JSON.stringify(checked.ledger));
      }
      if (this.initialSyncError) {
        this.metadata = { version: null, pending: false, importRequired: false, conflictCopy: false };
        this.persistMetadata();
        this.setSnapshot({ state: "error", message: this.initialSyncError });
        this.bootstrapped = true;
        return;
      }
      this.metadata = { version: null, pending: false, importRequired: true, conflictCopy: false };
      this.persistMetadata();
      this.setSnapshot({ state: "import-required" });
      this.bootstrapped = true;
      return;
    }

    this.metadata = { version: null, pending: false, importRequired: false, conflictCopy: false };
    this.persistMetadata();
    this.setSnapshot(
      this.initialSyncError
        ? { state: "error", message: this.initialSyncError }
        : { state: "ready" },
    );
    this.bootstrapped = true;
  }

  private async runSyncQueue(): Promise<void> {
    while (this.metadata.pending && !this.metadata.importRequired && !this.conflict) {
      if (isBrowserOffline()) {
        this.setSnapshot({ state: "offline" });
        return;
      }
      const rawValue = super.getItem(this.accountLedgerKey);
      if (rawValue === null) throw new Error("The device ledger is missing.");
      const checked = classifyStoredLedger(rawValue);
      if (checked.kind !== "saved") throw new Error("The device ledger could not be validated before sync.");
      const sentValue = JSON.stringify(checked.ledger);
      this.setSnapshot({ state: "syncing" });
      try {
        const result = await this.cloudStore.save(checked.ledger, this.metadata.version);
        if (result.kind === "conflict") {
          const currentCloud = await this.cloudStore.load();
          if (currentCloud && JSON.stringify(currentCloud.ledger) === sentValue) {
            const latestLocal = super.getItem(this.accountLedgerKey);
            this.metadata.version = currentCloud.version;
            this.metadata.pending = latestLocal !== sentValue;
            this.persistMetadata();
            if (!this.metadata.pending) {
              this.setSnapshot({ state: "synced" });
              return;
            }
            continue;
          }
          const latestLocal = super.getItem(this.accountLedgerKey);
          if (latestLocal !== null) super.setItem(this.conflictLedgerKey, latestLocal);
          this.metadata.pending = false;
          this.metadata.conflictCopy = true;
          this.persistMetadata();
          this.conflict = true;
          this.setSnapshot({ state: "conflict" });
          return;
        }
        const latest = super.getItem(this.accountLedgerKey);
        this.metadata.version = result.version;
        this.metadata.pending = latest !== sentValue;
        this.persistMetadata();
        if (!this.metadata.pending) this.setSnapshot({ state: "synced" });
      } catch {
        this.setSnapshot({ state: "error", message: "Could not sync yet. Your records are saved on this device." });
        return;
      }
    }
  }

  private persistMetadata(): void {
    super.setItem(this.metadataKey, JSON.stringify(this.metadata));
  }

  private getStorageAreaForRead(): Storage {
    super.getItem(this.metadataKey);
    const storageArea = this.getStorageArea();
    if (!storageArea) throw new Error("Browser storage is unavailable.");
    return storageArea;
  }

  private setSnapshot(snapshot: CloudSyncSnapshot): void {
    this.snapshot = this.initialSyncError
      ? { state: "error", message: this.initialSyncError }
      : snapshot;
    this.listeners.forEach((listener) => listener());
  }
}

function isSyncMetadata(value: unknown): value is SyncMetadata {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (candidate.version === null ||
      (typeof candidate.version === "number" && Number.isSafeInteger(candidate.version) && candidate.version >= 1)) &&
    typeof candidate.pending === "boolean" &&
    typeof candidate.importRequired === "boolean" &&
    (candidate.conflictCopy === undefined || typeof candidate.conflictCopy === "boolean");
}

function isBrowserOffline(): boolean {
  return typeof window !== "undefined" && !window.navigator.onLine;
}
