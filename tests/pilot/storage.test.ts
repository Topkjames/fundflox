import { describe, expect, it } from "vitest";
import {
  classifyBackupText,
  classifyStoredLedger,
  encodeRawStorageExport,
  isPilotLedgerStorageEvent,
  PILOT_LEDGER_STORAGE_KEY,
} from "../../lib/pilot/storage";
import { createEmptyLedger } from "../../lib/pilot/ledger";
import { createEmptyLedgerV2 } from "../../lib/pilot/ledgerV2";

describe("pilot ledger storage classification", () => {
  it("classifies a missing key as a new, unpersisted v2 ledger", () => {
    expect(classifyStoredLedger(null)).toMatchObject({
      kind: "new",
      ledger: createEmptyLedgerV2(),
      rawValue: null,
    });
  });

  it("classifies valid version-2 JSON as saved", () => {
    const rawValue = JSON.stringify({
      ...createEmptyLedgerV2(),
      sales: [{
        id: "sale-1",
        date: "2026-12-10",
        description: "Design",
        category: "Design",
        totalKobo: 100,
        payments: [],
        customerName: "Ada",
        settlement: { kind: "on-credit" },
      }],
    });
    expect(classifyStoredLedger(rawValue)).toMatchObject({
      kind: "saved",
      rawValue,
      ledger: { version: 2, sales: [{ customerName: "Ada" }] },
    });
  });

  it("classifies valid version-1 JSON as saved and preserves its raw value", () => {
    const rawValue = JSON.stringify(createEmptyLedger());
    expect(classifyStoredLedger(rawValue)).toMatchObject({
      kind: "saved",
      rawValue,
      overrideDefaulted: false,
    });
  });

  it("classifies malformed JSON as corrupted and retains the exact raw value", () => {
    const rawValue = "{not-json";
    expect(classifyStoredLedger(rawValue)).toMatchObject({ kind: "corrupted", rawValue });
  });

  it("classifies unsupported and missing versions before validation", () => {
    expect(classifyBackupText('{"version":3}')).toMatchObject({
      kind: "unsupported-version",
      version: 3,
    });
    expect(classifyBackupText("{}")).toMatchObject({
      kind: "unsupported-version",
      version: undefined,
    });
  });

  it("detects unknown properties before the validator can project them away", () => {
    const value = {
      ...createEmptyLedger(),
      futureField: true,
      sales: [{
        id: "sale-1",
        date: "2026-12-05",
        description: "Design",
        category: "Design",
        totalKobo: 100,
        payments: [{ id: "payment-1", date: "2026-12-05", amountKobo: 50, method: "cash", future: true }],
        future: true,
      }],
    };

    expect(classifyBackupText(JSON.stringify(value))).toMatchObject({
      kind: "compatibility-review",
      paths: ["$.futureField", "$.sales[0].future", "$.sales[0].payments[0].future"],
    });
  });

  it("does not treat operating-day override dates as unknown schema properties", () => {
    const result = classifyBackupText(JSON.stringify({
      ...createEmptyLedger(),
      operatingDayOverrides: { "2026-12-07": true },
    }));

    expect(result.kind).toBe("saved");
  });

  it("classifies invalid known version-1 data as corrupted", () => {
    const result = classifyBackupText(JSON.stringify({
      ...createEmptyLedger(),
      operatingDayOverrides: [],
    }));

    expect(result.kind).toBe("corrupted");
  });

  it("preserves valid Unicode as UTF-8 and unpaired surrogates as exact UTF-16 code units", () => {
    const unicode = encodeRawStorageExport("shop 🛍");
    expect(unicode.extension).toBe("txt");
    expect(Array.from(unicode.bytes)).toEqual(Array.from(new TextEncoder().encode("shop 🛍")));

    const unpaired = encodeRawStorageExport("a\ud800b");
    expect(unpaired.extension).toBe("utf16le.txt");
    expect(Array.from(unpaired.bytes)).toEqual([0x61, 0x00, 0x00, 0xd8, 0x62, 0x00]);
  });

  it("treats a localStorage clear event as a ledger invalidation", () => {
    const storageArea = {} as Storage;

    expect(isPilotLedgerStorageEvent({ key: null, storageArea }, storageArea)).toBe(true);
    expect(isPilotLedgerStorageEvent({ key: PILOT_LEDGER_STORAGE_KEY, storageArea }, storageArea)).toBe(true);
    expect(isPilotLedgerStorageEvent({ key: "fundflox.pilot.theme.v1", storageArea }, storageArea)).toBe(false);
    expect(isPilotLedgerStorageEvent({ key: null, storageArea }, null)).toBe(false);
  });
});
