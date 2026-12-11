import { describe, expect, it, vi } from "vitest";
import { createEmptyLedger } from "../../lib/pilot/ledger";
import { LedgerGateway, LocalLedgerStore, SupabaseLedgerStore } from "../../lib/pilot/ledgerStore";
import { PILOT_LEDGER_STORAGE_KEY, PilotLedgerStorage } from "../../lib/pilot/storage";

class MemoryStorage implements PilotLedgerStorage {
  value: string | null = null;

  getItem(key: string): string | null {
    expect(key).toBe(PILOT_LEDGER_STORAGE_KEY);
    return this.value;
  }

  setItem(key: string, value: string): void {
    expect(key).toBe(PILOT_LEDGER_STORAGE_KEY);
    this.value = value;
  }
}

describe("ledger stores", () => {
  it("validates and saves a local ledger with an expected revision", async () => {
    const storage = new MemoryStorage();
    const store = new LocalLedgerStore(storage, PILOT_LEDGER_STORAGE_KEY);
    const initial = await store.load();
    expect(initial).toBeNull();

    await expect(store.save(createEmptyLedger(), null)).resolves.toEqual({
      kind: "saved",
      version: 1,
    });
    await expect(store.load()).resolves.toMatchObject({
      version: 0,
      ledger: { version: 1 },
    });
  });

  it("does not overwrite when the cloud version changed", async () => {
    const update = vi.fn<LedgerGateway["update"]>().mockResolvedValue({ kind: "conflict" });
    const gateway: LedgerGateway = {
      load: vi.fn().mockResolvedValue({ data: createEmptyLedger(), version: 4 }),
      insert: vi.fn().mockResolvedValue({ kind: "saved", version: 1 }),
      update,
    };
    const store = new SupabaseLedgerStore("user-1", gateway);

    await expect(store.save(createEmptyLedger(), 4)).resolves.toEqual({ kind: "conflict" });
    expect(update).toHaveBeenCalledWith("user-1", createEmptyLedger(), 4);
  });

  it("rejects malformed or unsupported data before a cloud save", async () => {
    const gateway: LedgerGateway = {
      load: vi.fn().mockResolvedValue(null),
      insert: vi.fn(),
      update: vi.fn(),
    };
    const store = new SupabaseLedgerStore("user-1", gateway);

    await expect(store.save({ version: 3 }, null)).rejects.toThrow("supported, validated");
    expect(gateway.insert).not.toHaveBeenCalled();
  });
});
