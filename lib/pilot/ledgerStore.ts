import type { SupabaseClient } from "@supabase/supabase-js";
import { classifyStoredLedger, PilotLedgerData, PilotLedgerStorage } from "./storage";

export interface LedgerStoreRecord {
  ledger: PilotLedgerData;
  version: number | null;
}

export type LedgerStoreSaveResult =
  | { kind: "saved"; version: number }
  | { kind: "conflict" };

export interface LedgerStore {
  load(): Promise<LedgerStoreRecord | null>;
  save(ledger: unknown, expectedVersion: number | null): Promise<LedgerStoreSaveResult>;
}

export interface LedgerGateway {
  load(userId: string): Promise<{ data: unknown; version: number } | null>;
  insert(userId: string, data: PilotLedgerData): Promise<LedgerStoreSaveResult>;
  update(
    userId: string,
    data: PilotLedgerData,
    expectedVersion: number,
  ): Promise<LedgerStoreSaveResult>;
}

export class LocalLedgerStore implements LedgerStore {
  private version: number | null = null;
  private baseline: string | null | undefined;

  constructor(
    private readonly storage: PilotLedgerStorage,
    private readonly key: string,
  ) {}

  async load(): Promise<LedgerStoreRecord | null> {
    const raw = this.storage.getItem(this.key);
    if (raw === null) {
      this.version = null;
      this.baseline = null;
      return null;
    }
    const ledger = validatedLedger(raw);
    this.version = 0;
    this.baseline = raw;
    return { ledger, version: this.version };
  }

  async save(ledgerValue: unknown, expectedVersion: number | null): Promise<LedgerStoreSaveResult> {
    const currentRaw = this.storage.getItem(this.key);
    if (
      this.baseline === undefined ||
      currentRaw !== this.baseline ||
      expectedVersion !== this.version
    ) return { kind: "conflict" };
    const ledger = validatedValue(ledgerValue);
    const nextVersion = expectedVersion === null ? 1 : expectedVersion + 1;
    const serialized = JSON.stringify(ledger);
    this.storage.setItem(this.key, serialized);
    this.baseline = serialized;
    this.version = nextVersion;
    return { kind: "saved", version: nextVersion };
  }
}

export class SupabaseLedgerStore implements LedgerStore {
  constructor(
    private readonly userId: string,
    private readonly gateway: LedgerGateway,
  ) {}

  async load(): Promise<LedgerStoreRecord | null> {
    const row = await this.gateway.load(this.userId);
    if (!row) return null;
    return { ledger: validatedValue(row.data), version: row.version };
  }

  async save(ledgerValue: unknown, expectedVersion: number | null): Promise<LedgerStoreSaveResult> {
    const ledger = validatedValue(ledgerValue);
    return expectedVersion === null
      ? this.gateway.insert(this.userId, ledger)
      : this.gateway.update(this.userId, ledger, expectedVersion);
  }
}

export function createSupabaseLedgerStore(
  userId: string,
  client: SupabaseClient,
): SupabaseLedgerStore {
  const gateway: LedgerGateway = {
    async load(ownerId) {
      const { data, error } = await client
        .from("ledgers")
        .select("version,data")
        .eq("user_id", ownerId)
        .maybeSingle();
      if (error) throw new Error("The account ledger could not be loaded.");
      if (!data) return null;
      const version = Number(data.version);
      if (!Number.isSafeInteger(version) || version < 1) {
        throw new Error("The account ledger has an invalid version.");
      }
      return { data: data.data, version };
    },
    async insert(ownerId, data) {
      const { error } = await client.from("ledgers").insert({
        user_id: ownerId,
        version: 1,
        data,
      });
      if (error?.code === "23505") return { kind: "conflict" };
      if (error) throw new Error("The account ledger could not be saved.");
      return { kind: "saved", version: 1 };
    },
    async update(ownerId, data, expectedVersion) {
      const { data: row, error } = await client
        .from("ledgers")
        .update({
          data,
          version: expectedVersion + 1,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", ownerId)
        .eq("version", expectedVersion)
        .select("version")
        .maybeSingle();
      if (error) throw new Error("The account ledger could not be saved.");
      if (!row) return { kind: "conflict" };
      return { kind: "saved", version: Number(row.version) };
    },
  };
  return new SupabaseLedgerStore(userId, gateway);
}

function validatedLedger(raw: string): PilotLedgerData {
  const result = classifyStoredLedger(raw);
  if (result.kind !== "saved") {
    const reason = result.kind === "corrupted"
      ? result.reason
      : "The ledger data is not a supported, validated version.";
    throw new Error(reason);
  }
  return result.ledger;
}

function validatedValue(value: unknown): PilotLedgerData {
  let raw: string | undefined;
  try {
    raw = JSON.stringify(value);
  } catch {
    throw new Error("The ledger data could not be serialized.");
  }
  if (raw === undefined) throw new Error("The ledger data could not be serialized.");
  return validatedLedger(raw);
}
