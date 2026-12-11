import { LedgerData, validateLedgerData } from "./ledger";
import {
  createEmptyLedgerV2,
  LedgerDataV2,
  validateLedgerDataV2,
} from "./ledgerV2";

export type PilotLedgerData = LedgerData | LedgerDataV2;

export const PILOT_LEDGER_STORAGE_KEY = "fundflox.pilot.ledger.v1";

export interface PilotLedgerStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface RawStorageExport {
  bytes: Uint8Array;
  extension: "txt" | "utf16le.txt";
  mimeType: string;
}

export function isPilotLedgerStorageEvent(
  event: Pick<StorageEvent, "key" | "storageArea">,
  localStorageArea: Storage | null,
): boolean {
  return localStorageArea !== null &&
    event.storageArea === localStorageArea &&
    (event.key === null || event.key === PILOT_LEDGER_STORAGE_KEY);
}

export type PilotLedgerReadResult =
  | { kind: "new"; ledger: LedgerDataV2; rawValue: null }
  | { kind: "saved"; ledger: PilotLedgerData; rawValue: string; overrideDefaulted: boolean }
  | { kind: "corrupted"; rawValue: string; reason: string }
  | { kind: "compatibility-review"; rawValue: string; paths: readonly string[] }
  | { kind: "unsupported-version"; rawValue: string; version: unknown };

const ledgerKeys = [
  "version",
  "businessName",
  "dailySalesGoalKobo",
  "operatingWeekdays",
  "operatingDayOverrides",
  "sales",
  "expenses",
  "allocations",
];
const saleKeys = ["id", "date", "description", "category", "totalKobo", "payments"];
const expenseKeys = ["id", "date", "description", "category", "amountKobo", "payments"];
const allocationKeys = ["id", "date", "purpose", "amountKobo"];
const paymentKeys = ["id", "date", "amountKobo", "method"];

export class BrowserPilotLedgerStorage implements PilotLedgerStorage {
  private storageArea: Storage | null = null;

  constructor(private readonly getStorage: () => Storage) {}

  getStorageArea(): Storage | null {
    return this.storageArea;
  }

  getItem(key: string): string | null {
    return this.getStorageInstance().getItem(key);
  }

  setItem(key: string, value: string): void {
    this.getStorageInstance().setItem(key, value);
  }

  private getStorageInstance(): Storage {
    if (!this.storageArea) this.storageArea = this.getStorage();
    return this.storageArea;
  }
}

export function classifyStoredLedger(rawValue: string | null): PilotLedgerReadResult {
  if (rawValue === null) {
    return { kind: "new", ledger: createEmptyLedgerV2(), rawValue: null };
  }

  let value: unknown;
  try {
    value = JSON.parse(rawValue);
  } catch (error) {
    return {
      kind: "corrupted",
      rawValue,
      reason: error instanceof Error ? error.message : "The stored ledger is not valid JSON.",
    };
  }

  return classifyLedgerValue(value, rawValue);
}

export function classifyBackupText(parseText: string): PilotLedgerReadResult {
  let value: unknown;
  try {
    value = JSON.parse(parseText);
  } catch (error) {
    return {
      kind: "corrupted",
      rawValue: parseText,
      reason: error instanceof Error ? error.message : "The backup is not valid JSON.",
    };
  }

  return classifyLedgerValue(value, parseText);
}

export function encodeRawStorageExport(value: string): RawStorageExport {
  if (!hasUnpairedSurrogate(value)) {
    return {
      bytes: new TextEncoder().encode(value),
      extension: "txt",
      mimeType: "text/plain;charset=utf-8",
    };
  }

  const bytes = new Uint8Array(value.length * 2);
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    bytes[index * 2] = codeUnit & 0xff;
    bytes[index * 2 + 1] = codeUnit >> 8;
  }
  return {
    bytes,
    extension: "utf16le.txt",
    mimeType: "application/octet-stream",
  };
}

function classifyLedgerValue(value: unknown, rawValue: string): PilotLedgerReadResult {
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2)) {
    return {
      kind: "unsupported-version",
      rawValue,
      version: isRecord(value) ? value.version : undefined,
    };
  }

  const paths = value.version === 2 ? findUnknownV2Paths(value) : findUnknownPaths(value);
  if (paths.length > 0) {
    return { kind: "compatibility-review", rawValue, paths };
  }

  try {
    if (value.version === 2) {
      return {
        kind: "saved",
        ledger: validateLedgerDataV2(value),
        rawValue,
        overrideDefaulted: false,
      };
    }
    return {
      kind: "saved",
      ledger: validateLedgerData(value),
      rawValue,
      overrideDefaulted:
        !Object.prototype.hasOwnProperty.call(value, "operatingDayOverrides") ||
        value.operatingDayOverrides === null,
    };
  } catch (error) {
    return {
      kind: "corrupted",
      rawValue,
      reason: error instanceof Error ? error.message : "The stored ledger is invalid.",
    };
  }
}

function findUnknownPaths(value: Record<string, unknown>): string[] {
  const paths: string[] = [];
  collectUnknownKeys(value, ledgerKeys, "$", paths);

  if (Array.isArray(value.sales)) {
    value.sales.forEach((sale, index) => {
      if (!isRecord(sale)) return;
      const path = `$.sales[${index}]`;
      collectUnknownKeys(sale, saleKeys, path, paths);
      collectPaymentPaths(sale.payments, `${path}.payments`, paths);
    });
  }

  if (Array.isArray(value.expenses)) {
    value.expenses.forEach((expense, index) => {
      if (!isRecord(expense)) return;
      const path = `$.expenses[${index}]`;
      collectUnknownKeys(expense, expenseKeys, path, paths);
      collectPaymentPaths(expense.payments, `${path}.payments`, paths);
    });
  }

  if (Array.isArray(value.allocations)) {
    value.allocations.forEach((allocation, index) => {
      if (isRecord(allocation)) {
        collectUnknownKeys(allocation, allocationKeys, `$.allocations[${index}]`, paths);
      }
    });
  }

  return paths;
}

function findUnknownV2Paths(value: Record<string, unknown>): string[] {
  const paths: string[] = [];
  collectUnknownKeys(value, ledgerKeys, "$", paths);

  if (Array.isArray(value.sales)) {
    value.sales.forEach((sale, index) => {
      if (!isRecord(sale)) return;
      const path = `$.sales[${index}]`;
      collectUnknownKeys(
        sale,
        [...saleKeys, "settlement", "customerName", "historicalReviewStatus"],
        path,
        paths,
      );
      if (isRecord(sale.settlement)) {
        collectUnknownKeys(sale.settlement, ["kind"], `${path}.settlement`, paths);
      }
      collectPaymentPaths(sale.payments, `${path}.payments`, paths);
    });
  }

  if (Array.isArray(value.expenses)) {
    value.expenses.forEach((expense, index) => {
      if (!isRecord(expense)) return;
      const path = `$.expenses[${index}]`;
      collectUnknownKeys(expense, expenseKeys, path, paths);
      collectPaymentPaths(expense.payments, `${path}.payments`, paths);
    });
  }

  if (Array.isArray(value.allocations)) {
    value.allocations.forEach((allocation, index) => {
      if (isRecord(allocation)) {
        collectUnknownKeys(allocation, allocationKeys, `$.allocations[${index}]`, paths);
      }
    });
  }

  return paths;
}

function collectPaymentPaths(value: unknown, path: string, paths: string[]): void {
  if (!Array.isArray(value)) return;
  value.forEach((payment, index) => {
    if (isRecord(payment)) {
      collectUnknownKeys(payment, paymentKeys, `${path}[${index}]`, paths);
    }
  });
}

function collectUnknownKeys(
  value: Record<string, unknown>,
  allowedKeys: readonly string[],
  path: string,
  paths: string[],
): void {
  for (const key of Object.keys(value)) {
    if (!allowedKeys.includes(key)) paths.push(`${path}.${key}`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (index + 1 >= value.length || next < 0xdc00 || next > 0xdfff) return true;
      index += 1;
    } else if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      return true;
    }
  }
  return false;
}
