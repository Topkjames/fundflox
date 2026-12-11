import { describe, expect, it } from "vitest";
import { createEmptyLedger } from "../../lib/pilot/ledger";
import {
  MAX_LEDGER_ID_CANDIDATES,
  PilotLedgerCoordinator,
} from "../../lib/pilot/ledgerCoordinator";
import { PILOT_LEDGER_STORAGE_KEY, PilotLedgerStorage } from "../../lib/pilot/storage";

class MemoryStorage implements PilotLedgerStorage {
  value: string | null = null;
  writes: string[] = [];
  failWrites = false;
  failReads = false;

  getItem(key: string): string | null {
    if (this.failReads) throw new Error("read blocked");
    return key === PILOT_LEDGER_STORAGE_KEY ? this.value : null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error("write blocked");
    if (key !== PILOT_LEDGER_STORAGE_KEY) throw new Error("unexpected key");
    this.writes.push(value);
    this.value = value;
  }
}

describe("PilotLedgerCoordinator", () => {
  it("keeps a missing ledger new until the first successful user mutation", () => {
    const storage = new MemoryStorage();
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.setWriterAccess({ state: "owner" });

    coordinator.initialize();
    expect(coordinator.getSnapshot().storage.state).toBe("new");
    expect(storage.writes).toHaveLength(0);

    const result = coordinator.commit((ledger) => ({ ...ledger, businessName: "Shop" }));

    expect(result.ok).toBe(true);
    expect(coordinator.getSnapshot().storage).toMatchObject({
      state: "saved",
      revision: 1,
      persistedRevision: 1,
      ledger: { businessName: "Shop" },
    });
    expect(storage.writes).toHaveLength(1);
  });

  it("retains a failed ordinary mutation as unsaved and retries the latest revision", () => {
    const storage = new MemoryStorage();
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();
    storage.failWrites = true;

    const failed = coordinator.commit((ledger) => ({ ...ledger, businessName: "Shop" }));

    expect(failed.ok).toBe(false);
    expect(coordinator.getSnapshot().storage).toMatchObject({
      state: "unsaved",
      revision: 1,
      persistedRevision: null,
      ledger: { businessName: "Shop" },
    });

    storage.failWrites = false;
    expect(coordinator.retryLatest().ok).toBe(true);
    expect(coordinator.getSnapshot().storage).toMatchObject({
      state: "saved",
      revision: 1,
      persistedRevision: 1,
    });
  });

  it("isolates the active ledger when a mutator changes its input and throws", () => {
    const storage = new MemoryStorage();
    storage.value = JSON.stringify(createEmptyLedger());
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();
    const before = coordinator.getSnapshot();

    const result = coordinator.commit((ledger) => {
      Reflect.set(ledger, "businessName", "Mutated input");
      throw new Error("mutation failed");
    });

    expect(result).toMatchObject({ ok: false, error: "mutation failed" });
    expect(coordinator.getSnapshot()).toBe(before);
    expect(storage.writes).toHaveLength(0);
    const status = coordinator.getSnapshot().storage;
    expect(status.state === "saved" && status.ledger.businessName).toBe("");
  });

  it("isolates the active ledger when a mutator changes its input and returns invalid data", () => {
    const storage = new MemoryStorage();
    storage.value = JSON.stringify(createEmptyLedger());
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();
    const before = coordinator.getSnapshot();

    const result = coordinator.commit((ledger) => {
      Reflect.set(ledger, "businessName", "Mutated input");
      Reflect.set(ledger, "version", 2);
      return ledger;
    });

    expect(result.ok).toBe(false);
    expect(coordinator.getSnapshot()).toBe(before);
    expect(storage.writes).toHaveLength(0);
    const status = coordinator.getSnapshot().storage;
    expect(status.state === "saved" && status.ledger.businessName).toBe("");
  });

  it("persists a successful mutation made to the isolated input copy", () => {
    const storage = new MemoryStorage();
    storage.value = JSON.stringify(createEmptyLedger());
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();

    const result = coordinator.commit((ledger) => {
      Reflect.set(ledger, "businessName", "Shop");
      return ledger;
    });

    expect(result.ok).toBe(true);
    expect(storage.writes).toEqual([JSON.stringify({ ...createEmptyLedger(), businessName: "Shop" })]);
    expect(coordinator.getSnapshot().storage).toMatchObject({
      state: "saved",
      ledger: { businessName: "Shop" },
    });
  });

  it("prevents callers from mutating a published snapshot", () => {
    const storage = new MemoryStorage();
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.initialize();
    const snapshot = coordinator.getSnapshot();

    expect(snapshot.storage.state).toBe("new");
    if (snapshot.storage.state !== "new") throw new Error("Expected a new ledger.");
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.storage)).toBe(true);
    expect(Object.isFrozen(snapshot.storage.ledger)).toBe(true);
    expect(Object.isFrozen(snapshot.storage.ledger.operatingWeekdays)).toBe(true);
    expect(Reflect.set(snapshot.storage.ledger, "businessName", "External mutation")).toBe(false);
    expect(Reflect.set(snapshot.storage.ledger.operatingWeekdays, "0", 0)).toBe(false);
    expect(coordinator.getSnapshot()).toBe(snapshot);
    expect(coordinator.getSnapshot().storage).toMatchObject({
      state: "new",
      ledger: { businessName: "" },
    });
  });

  it("blocks writes and marks stale when the stored baseline changes", () => {
    const storage = new MemoryStorage();
    storage.value = JSON.stringify(createEmptyLedger());
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();
    storage.value = JSON.stringify({ ...createEmptyLedger(), businessName: "External" });

    const result = coordinator.commit((ledger) => ({ ...ledger, businessName: "Local" }));

    expect(result.ok).toBe(false);
    expect(coordinator.getSnapshot().storage).toMatchObject({
      state: "stale",
      ledger: { businessName: "" },
      externalRawValue: storage.value,
    });
    expect(storage.writes).toHaveLength(0);
  });

  it("does not activate a replacement until persistence succeeds", () => {
    const original = { ...createEmptyLedger(), businessName: "Original" };
    const storage = new MemoryStorage();
    storage.value = JSON.stringify(original);
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();
    storage.failWrites = true;

    const failed = coordinator.replace({ ...createEmptyLedger(), businessName: "Replacement" });

    expect(failed.ok).toBe(false);
    expect(coordinator.getSnapshot().storage).toMatchObject({
      state: "saved",
      ledger: { businessName: "Original" },
    });
    expect(coordinator.getSnapshot().recoveryCandidate).toMatchObject({
      businessName: "Replacement",
    });
    expect(storage.value).toBe(JSON.stringify(original));

    storage.failWrites = false;
    expect(coordinator.retryReplacement().ok).toBe(true);
    expect(coordinator.getSnapshot().storage).toMatchObject({
      state: "saved",
      ledger: { businessName: "Replacement" },
    });
    expect(coordinator.getSnapshot().recoveryCandidate).toBeNull();
  });

  it("checks newly generated payment IDs against all current ledger IDs", () => {
    const original = {
      ...createEmptyLedger(),
      sales: [{
        id: "sale-id",
        date: "2026-12-05",
        description: "Design",
        category: "Design",
        totalKobo: 100,
        payments: [{ id: "payment-collision", date: "2026-12-05", amountKobo: 50, method: "cash" as const }],
      }],
      expenses: [{
        id: "expense-id",
        date: "2026-12-05",
        description: "Fuel",
        category: "Fuel",
        amountKobo: 100,
        payments: [],
      }],
      allocations: [{
        id: "allocation-id",
        date: "2026-12-05",
        purpose: "Rent",
        amountKobo: 50,
      }],
    };
    const storage = new MemoryStorage();
    storage.value = JSON.stringify(original);
    const candidates = ["sale-id", "payment-collision", "expense-id", "allocation-id", "fresh-payment"];
    const coordinator = new PilotLedgerCoordinator(storage, () => candidates.shift() ?? "unexpected");
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();

    const result = coordinator.commit((ledger, allocateId) => ({
      ...ledger,
      sales: ledger.sales.map((sale) => ({
        ...sale,
        payments: [...sale.payments, {
          id: allocateId("payment"),
          date: "2026-12-05",
          amountKobo: 50,
          method: "cash",
        }],
      })),
    }));

    expect(result.ok).toBe(true);
    const status = coordinator.getSnapshot().storage;
    expect(status.state === "saved" && status.ledger.sales[0].payments[1].id).toBe("fresh-payment");
  });

  it("aborts ID exhaustion before changing state or writing storage", () => {
    const original = {
      ...createEmptyLedger(),
      sales: [{
        id: "collision",
        date: "2026-12-05",
        description: "Design",
        category: "Design",
        totalKobo: 100,
        payments: [],
      }],
    };
    const storage = new MemoryStorage();
    storage.value = JSON.stringify(original);
    let attempts = 0;
    const coordinator = new PilotLedgerCoordinator(storage, () => {
      attempts += 1;
      return "collision";
    });
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();

    const before = coordinator.getSnapshot();
    const result = coordinator.commit((ledger, allocateId) => {
      Reflect.set(ledger, "businessName", "Mutated before exhaustion");
      return {
        ...ledger,
        allocations: [{
          id: allocateId("allocation"),
          date: "2026-12-05",
          purpose: "Rent",
          amountKobo: 100,
        }],
      };
    });

    expect(result.ok).toBe(false);
    expect(attempts).toBe(MAX_LEDGER_ID_CANDIDATES);
    expect(storage.writes).toHaveLength(0);
    expect(coordinator.getSnapshot()).toBe(before);
    expect(coordinator.getSnapshot().storage).toMatchObject({
      state: "saved",
      ledger: { businessName: "" },
    });
  });

  it("preserves the original ledger and recovery candidate when replacement baseline reads fail", () => {
    const original = { ...createEmptyLedger(), businessName: "Original" };
    const storage = new MemoryStorage();
    storage.value = JSON.stringify(original);
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();
    storage.failReads = true;

    const result = coordinator.replace({ ...createEmptyLedger(), businessName: "Replacement" });

    expect(result.ok).toBe(false);
    expect(storage.value).toBe(JSON.stringify(original));
    expect(storage.writes).toHaveLength(0);
    expect(coordinator.getSnapshot().storage).toMatchObject({
      state: "saved",
      ledger: { businessName: "Original" },
    });
    expect(coordinator.getSnapshot().recoveryCandidate).toMatchObject({
      businessName: "Replacement",
    });
  });

  it("blocks coordinator writes for read-only tabs", () => {
    const storage = new MemoryStorage();
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.setWriterAccess({ state: "read-only", reason: "Lock held elsewhere." });
    coordinator.initialize();

    expect(coordinator.commit((ledger) => ({ ...ledger, businessName: "Blocked" })).ok).toBe(false);
    expect(storage.writes).toHaveLength(0);
  });

  it("preserves unsaved state when the retry baseline read fails", () => {
    const storage = new MemoryStorage();
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();
    storage.failWrites = true;
    coordinator.commit((ledger) => ({ ...ledger, businessName: "Shop" }));
    storage.failWrites = false;
    storage.failReads = true;

    expect(coordinator.retryLatest().ok).toBe(false);
    expect(coordinator.getSnapshot().storage).toMatchObject({
      state: "unsaved",
      ledger: { businessName: "Shop" },
    });
    expect(coordinator.getSnapshot().operationError).toBe("read blocked");
  });

  it("migrates a saved v1 ledger to v2 only through an atomic persisted replacement", () => {
    const original = {
      ...createEmptyLedger(),
      businessName: "Original",
      sales: [{
        id: "sale-1",
        date: "2026-12-10",
        description: "Design",
        category: "Design",
        totalKobo: 100,
        payments: [],
      }],
    };
    const storage = new MemoryStorage();
    storage.value = JSON.stringify(original);
    const coordinator = new PilotLedgerCoordinator(storage);
    coordinator.setWriterAccess({ state: "owner" });
    coordinator.initialize();

    expect(coordinator.migrateV1ToV2(original).ok).toBe(true);
    const status = coordinator.getSnapshot().storage;
    expect(status.state).toBe("saved");
    if (status.state !== "saved") throw new Error("Expected saved ledger.");
    expect(status.ledger.version).toBe(2);
    if (status.ledger.version !== 2) throw new Error("Expected v2 ledger.");
    expect(status.ledger.sales[0]).toMatchObject({
      historicalReviewStatus: "unverified",
      settlement: { kind: "historical-unverified" },
    });
  });
});
