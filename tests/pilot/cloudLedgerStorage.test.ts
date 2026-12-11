import { describe, expect, it, vi } from "vitest";
import { CloudLedgerStorage } from "../../lib/pilot/cloudLedgerStorage";
import { createEmptyLedger } from "../../lib/pilot/ledger";
import { LedgerStore } from "../../lib/pilot/ledgerStore";
import { PILOT_LEDGER_STORAGE_KEY } from "../../lib/pilot/storage";

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length(): number { return this.values.size; }
  clear(): void { this.values.clear(); }
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  key(index: number): string | null { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string): void { this.values.delete(key); }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

describe("cloud-backed local ledger storage", () => {
  it("keeps local saves available and does not attempt sync while the ledger table is missing", async () => {
    const cloudStore: LedgerStore = {
      load: vi.fn(),
      save: vi.fn(),
    };
    const localStorage = new MemoryStorage();
    const storage = new CloudLedgerStorage(
      () => localStorage,
      "account-1",
      null,
      null,
      cloudStore,
      "Apply the ledger migration.",
    );
    const ledger = createEmptyLedger();

    expect(storage.getItem(PILOT_LEDGER_STORAGE_KEY)).toBeNull();
    storage.setItem(PILOT_LEDGER_STORAGE_KEY, JSON.stringify(ledger));
    await storage.syncPending();

    expect(storage.getSnapshot()).toEqual({ state: "error", message: "Apply the ledger migration." });
    expect(storage.getItem(PILOT_LEDGER_STORAGE_KEY)).toBe(JSON.stringify(ledger));
    expect(cloudStore.save).not.toHaveBeenCalled();
  });

  it("preserves existing local records in device-only mode", () => {
    const cloudStore: LedgerStore = {
      load: vi.fn(),
      save: vi.fn(),
    };
    const localStorage = new MemoryStorage();
    const ledger = { ...createEmptyLedger(), businessName: "My shop" };
    localStorage.setItem(PILOT_LEDGER_STORAGE_KEY, JSON.stringify(ledger));
    const storage = new CloudLedgerStorage(
      () => localStorage,
      "device",
      null,
      null,
      cloudStore,
      "Cloud sign-in is not configured.",
    );

    expect(storage.getItem(PILOT_LEDGER_STORAGE_KEY)).toBe(JSON.stringify(ledger));
    expect(storage.requiresImport()).toBe(false);
    expect(storage.getSnapshot()).toEqual({
      state: "error",
      message: "Cloud sign-in is not configured.",
    });
  });

  it("refuses a stale cloud save and retains the unsynced device copy", async () => {
    const localLedger = { ...createEmptyLedger(), businessName: "Device copy" };
    const cloudLedger = { ...createEmptyLedger(), businessName: "Other device" };
    const cloudStore: LedgerStore = {
      load: vi.fn().mockResolvedValue({ ledger: cloudLedger, version: 3 }),
      save: vi.fn().mockResolvedValue({ kind: "conflict" }),
    };
    const localStorage = new MemoryStorage();
    const storage = new CloudLedgerStorage(
      () => localStorage,
      "account-1",
      null,
      null,
      cloudStore,
    );

    expect(storage.getItem(PILOT_LEDGER_STORAGE_KEY)).toBeNull();
    storage.setItem(PILOT_LEDGER_STORAGE_KEY, JSON.stringify(localLedger));
    await storage.syncPending();

    expect(cloudStore.save).toHaveBeenCalledOnce();
    expect(storage.getSnapshot()).toEqual({ state: "conflict" });
    expect(storage.getItem(PILOT_LEDGER_STORAGE_KEY)).toBe(JSON.stringify(localLedger));
    expect(storage.getConflictCopy()).toBe(JSON.stringify(localLedger));
  });
});
