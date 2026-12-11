
import { describe, expect, it } from "vitest";
import { createEmptyLedger } from "../../lib/pilot/ledger";
import {
  confirmedOutstandingSaleKobo,
  isSaleEligibleForPayment,
  migrateV1LedgerToV2,
  validateLedgerDataV2,
} from "../../lib/pilot/ledgerV2";

const v1Base = createEmptyLedger();

function makeSale(overrides: Record<string, unknown> = {}) {
  return {
    id: "sale-1",
    date: "2026-12-10",
    description: "Design work",
    category: "Design",
    totalKobo: 2_000_000,
    payments: [],
    ...overrides,
  };
}

describe("FundFlox v2 settlement model", () => {
  it("migrates a v1 sale with no payments as historical-unverified", () => {
    const migrated = migrateV1LedgerToV2({
      ...v1Base,
      sales: [makeSale()],
    });

    expect(migrated.sales[0].settlement).toEqual({
      kind: "historical-unverified",
    });
    expect(migrated.sales[0].historicalReviewStatus).toBe("unverified");
    expect(isSaleEligibleForPayment(migrated.sales[0])).toBe(false);
    expect(confirmedOutstandingSaleKobo(migrated.sales[0])).toBe(0);
  });

  it("migrates a v1 sale with payments without inferring its remaining debt", () => {
    const migrated = migrateV1LedgerToV2({
      ...v1Base,
      sales: [
        makeSale({
          payments: [{
            id: "payment-1",
            date: "2026-12-10",
            amountKobo: 500_000,
            method: "cash",
          }],
        }),
      ],
    });

    expect(migrated.sales[0].settlement).toEqual({
      kind: "historical-with-payments",
    });
    expect(migrated.sales[0].payments).toHaveLength(1);
    expect(isSaleEligibleForPayment(migrated.sales[0])).toBe(false);
    expect(confirmedOutstandingSaleKobo(migrated.sales[0])).toBe(0);
  });

  it("preserves a zero-total historical sale through the migration-only path", () => {
    const migrated = migrateV1LedgerToV2({
      ...v1Base,
      sales: [makeSale({ totalKobo: 0 })],
    });

    expect(migrated.sales[0].totalKobo).toBe(0);
    expect(migrated.sales[0].settlement).toEqual({
      kind: "historical-zero-total",
    });
  });

  it("accepts a valid explicitly recorded on-credit sale", () => {
    const ledger = validateLedgerDataV2({
      ...v1Base,
      version: 2,
      sales: [{
        ...makeSale(),
        settlement: { kind: "on-credit" },
      }],
    });

    expect(isSaleEligibleForPayment(ledger.sales[0])).toBe(true);
    expect(confirmedOutstandingSaleKobo(ledger.sales[0])).toBe(2_000_000);
  });

  it("accepts a valid partial-payment sale and calculates confirmed outstanding", () => {
    const ledger = validateLedgerDataV2({
      ...v1Base,
      version: 2,
      sales: [{
        ...makeSale({
          payments: [{
            id: "payment-1",
            date: "2026-12-10",
            amountKobo: 500_000,
            method: "transfer",
          }],
        }),
        settlement: { kind: "partial-payment" },
      }],
    });

    expect(confirmedOutstandingSaleKobo(ledger.sales[0])).toBe(1_500_000);
  });

  it("rejects a partial-payment sale with no payments", () => {
    expect(() =>
      validateLedgerDataV2({
        ...v1Base,
        version: 2,
        sales: [{
          ...makeSale(),
          settlement: { kind: "partial-payment" },
        }],
      }),
    ).toThrow("A partial-payment sale must have a positive payment below its total.");
  });

  it("rejects an on-credit sale that already contains payments", () => {
    expect(() =>
      validateLedgerDataV2({
        ...v1Base,
        version: 2,
        sales: [{
          ...makeSale({
            payments: [{
              id: "payment-1",
              date: "2026-12-10",
              amountKobo: 100_000,
              method: "cash",
            }],
          }),
          settlement: { kind: "on-credit" },
        }],
      }),
    ).toThrow("An on-credit sale must have a positive total and no payments.");
  });

  it("requires a review status for historical-unverified sales", () => {
    expect(() =>
      validateLedgerDataV2({
        ...v1Base,
        version: 2,
        sales: [{
          ...makeSale(),
          settlement: { kind: "historical-unverified" },
        }],
      }),
    ).toThrow("An unverified historical sale requires a review status and no payments.");
  });

  it("does not count historical-unverified sales as confirmed receivables after review", () => {
    const ledger = validateLedgerDataV2({
      ...v1Base,
      version: 2,
      sales: [{
        ...makeSale(),
        settlement: { kind: "historical-unverified" },
        historicalReviewStatus: "owner-reviewed",
      }],
    });

    expect(confirmedOutstandingSaleKobo(ledger.sales[0])).toBe(0);
    expect(isSaleEligibleForPayment(ledger.sales[0])).toBe(false);
  });
});
