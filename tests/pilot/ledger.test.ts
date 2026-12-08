import { describe, expect, it } from "vitest";
import {
  calculateLedgerSummary,
  createEmptyLedger,
  outstandingSaleKobo,
  validateLedgerData,
} from "../../lib/pilot/ledger";

const sampleLedger = {
  ...createEmptyLedger(),
  dailySalesGoalKobo: 5_000_000,
  sales: [
    {
      id: "sale-1",
      date: "2026-12-05",
      description: "Poster design",
      category: "Design",
      totalKobo: 8_000_000,
      payments: [{ id: "payment-1", date: "2026-12-05", amountKobo: 3_000_000, method: "cash" as const }],
    },
  ],
  expenses: [
    {
      id: "expense-1",
      date: "2026-12-05",
      description: "Generator fuel",
      category: "Electricity & fuel",
      amountKobo: 1_000_000,
      payments: [{ id: "payment-2", date: "2026-12-06", amountKobo: 400_000, method: "cash" as const }],
    },
  ],
  allocations: [
    { id: "allocation-1", date: "2026-12-05", purpose: "Rent", amountKobo: 200_000 },
  ],
};

describe("pilot ledger calculations", () => {
  it("keeps sales, receipts, unpaid balances, expenses and set-asides distinct", () => {
    const summary = calculateLedgerSummary(sampleLedger, "day", "2026-12-05");

    expect(summary.salesKobo).toBe(8_000_000);
    expect(summary.receivedKobo).toBe(3_000_000);
    expect(summary.receivablesKobo).toBe(5_000_000);
    expect(summary.expensesKobo).toBe(1_000_000);
    expect(summary.expensePaymentsKobo).toBe(0);
    expect(summary.unpaidExpensesKobo).toBe(1_000_000);
    expect(summary.allocationsKobo).toBe(200_000);
    expect(summary.goalKobo).toBe(5_000_000);
    expect(summary.expenseShares[0]).toEqual({
      category: "Electricity & fuel",
      amountKobo: 1_000_000,
      percent: 12.5,
    });
  });

  it("counts a later customer payment as cash, not a second sale", () => {
    const withPayment = {
      ...sampleLedger,
      sales: [
        {
          ...sampleLedger.sales[0],
          payments: [
            ...sampleLedger.sales[0].payments,
            { id: "payment-3", date: "2026-12-06", amountKobo: 2_000_000, method: "transfer" as const },
          ],
        },
      ],
    };
    const summary = calculateLedgerSummary(withPayment, "day", "2026-12-06");

    expect(summary.salesKobo).toBe(0);
    expect(summary.receivedKobo).toBe(2_000_000);
    expect(summary.receivablesKobo).toBe(3_000_000);
    expect(outstandingSaleKobo(withPayment.sales[0])).toBe(3_000_000);
  });

  it("reduces an expense balance only when its later payment is dated", () => {
    const summary = calculateLedgerSummary(sampleLedger, "day", "2026-12-06");

    expect(summary.expensesKobo).toBe(0);
    expect(summary.expensePaymentsKobo).toBe(400_000);
    expect(summary.unpaidExpensesKobo).toBe(600_000);
  });

  it("calculates monthly goals from configured open days and excludes Sundays", () => {
    const summary = calculateLedgerSummary(sampleLedger, "month", "2026-12-05");

    expect(summary.operatingDays).toBe(27);
    expect(summary.goalKobo).toBe(135_000_000);

    const sundaySummary = calculateLedgerSummary(sampleLedger, "day", "2026-12-06");
    expect(sundaySummary.isOperatingDay).toBe(false);
    expect(sundaySummary.goalKobo).toBe(0);
  });

  it("allows one-off open days without changing the regular weekly schedule", () => {
    const withSundayOpen = {
      ...sampleLedger,
      operatingDayOverrides: { "2026-12-06": true },
    };

    expect(calculateLedgerSummary(withSundayOpen, "day", "2026-12-06").goalKobo).toBe(5_000_000);
    expect(calculateLedgerSummary(withSundayOpen, "month", "2026-12-06").operatingDays).toBe(28);
    expect(withSundayOpen.operatingWeekdays).not.toContain(0);
  });

  it("rejects imported records whose payments exceed their sale", () => {
    expect(() =>
      validateLedgerData({
        ...sampleLedger,
        sales: [
          {
            ...sampleLedger.sales[0],
            payments: [
              { id: "payment-1", date: "2026-12-05", amountKobo: 8_000_001, method: "cash" },
            ],
          },
        ],
      }),
    ).toThrow("Payments cannot exceed the sale or expense amount.");
  });

  it("accepts a missing operating-day override property as an empty map", () => {
    const oldBackup: Record<string, unknown> = JSON.parse(JSON.stringify(createEmptyLedger()));
    delete oldBackup.operatingDayOverrides;
    expect(validateLedgerData(oldBackup).operatingDayOverrides).toEqual({});
  });

  it("accepts an explicitly null operating-day override property as an empty map", () => {
    const oldBackup = {
      ...createEmptyLedger(),
      operatingDayOverrides: null,
    };

    expect(validateLedgerData(oldBackup).operatingDayOverrides).toEqual({});
  });

  it.each([[], "invalid", 42, true])("rejects malformed operating-day overrides: %j", (overrides) => {
    expect(() => validateLedgerData({
      ...createEmptyLedger(),
      operatingDayOverrides: overrides,
    })).toThrow("The backup contains invalid settings or ledger records.");
  });

  it("does not imply an expense percentage when there are no sales", () => {
    const ledger = {
      ...createEmptyLedger(),
      expenses: [{
        id: "expense-only",
        date: "2026-12-05",
        description: "Fuel",
        category: "Electricity & fuel",
        amountKobo: 100_000,
        payments: [],
      }],
    };

    expect(calculateLedgerSummary(ledger, "day", "2026-12-05").expenseShares[0].percent).toBeNull();
  });
});
