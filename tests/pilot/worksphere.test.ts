import { describe, expect, it } from "vitest";
import { createEmptyLedger } from "../../lib/pilot/ledger";
import { answerWorkSphere } from "../../lib/pilot/worksphere";

const ledger = {
  ...createEmptyLedger(),
  sales: [
    {
      id: "sale-1",
      date: "2026-12-05",
      description: "Design work",
      category: "Design",
      totalKobo: 10_000_000,
      payments: [
        { id: "payment-1", date: "2026-12-05", amountKobo: 4_000_000, method: "cash" as const },
      ],
    },
  ],
  expenses: [
    {
      id: "expense-1",
      date: "2026-12-05",
      description: "Generator fuel",
      category: "Electricity & fuel",
      amountKobo: 1_000_000,
      payments: [],
    },
  ],
  allocations: [
    { id: "allocation-1", date: "2026-12-05", purpose: "Rent", amountKobo: 300_000 },
  ],
};

describe("WorkSphere local ledger answers", () => {
  it("reports sales separately from cash collected", () => {
    const answer = answerWorkSphere("How much did I sell?", ledger, "day", "2026-12-05");

    expect(answer).toContain("₦100,000.00");
    expect(answer).toContain("₦40,000.00");
    expect(answer).toContain("tracked separately");
  });

  it("answers customer receivable and expense questions from the ledger", () => {
    expect(answerWorkSphere("What do customers owe?", ledger, "day", "2026-12-05"))
      .toContain("₦60,000.00");
    expect(answerWorkSphere("How much did I spend?", ledger, "day", "2026-12-05"))
      .toContain("₦10,000.00");
  });

  it("does not describe a sales-minus-expenses difference as profit", () => {
    const answer = answerWorkSphere("Was I profitable?", ledger, "day", "2026-12-05");

    expect(answer).toContain("I can’t call that profit");
  });

  it("clarifies when the selected date has no scheduled sales goal", () => {
    const answer = answerWorkSphere("Am I on track for my goal?", ledger, "day", "2026-12-06");

    expect(answer).toContain("no sales goal");
  });
});
