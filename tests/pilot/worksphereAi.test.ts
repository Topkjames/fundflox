import { describe, expect, it, vi } from "vitest";
import { createEmptyLedger } from "../../lib/pilot/ledger";
import {
  answerWithWorkSphereAi,
  buildWorkSphereAiInput,
} from "../../lib/pilot/worksphereAi";
import { answerWorkSphere } from "../../lib/pilot/worksphere";

const ledger = {
  ...createEmptyLedger(),
  sales: [
    {
      id: "sale-private-id",
      date: "2026-12-07",
      description: "Private customer project",
      category: "Design",
      totalKobo: 10_000_000,
      payments: [
        { id: "payment-1", date: "2026-12-07", amountKobo: 4_000_000, method: "cash" as const },
      ],
    },
  ],
  expenses: [
    {
      id: "expense-1",
      date: "2026-12-08",
      description: "Private supplier description",
      category: "Supplies",
      amountKobo: 1_000_000,
      payments: [],
    },
  ],
};

describe("WorkSphere Gemini grounding", () => {
  it("sends only summary aggregates and includes daily sales for the selected week", () => {
    const input = buildWorkSphereAiInput(
      "Which day was best this week?",
      ledger,
      "month",
      "2026-12-09",
    );

    expect(input.aggregates.weekSalesByDay).toEqual([
      { day: "Monday", sales: "₦100,000.00" },
      { day: "Tuesday", sales: "₦0.00" },
      { day: "Wednesday", sales: "₦0.00" },
      { day: "Thursday", sales: "₦0.00" },
      { day: "Friday", sales: "₦0.00" },
      { day: "Saturday", sales: "₦0.00" },
      { day: "Sunday", sales: "₦0.00" },
    ]);
    const serialized = JSON.stringify(input);
    expect(serialized).not.toContain("Private customer project");
    expect(serialized).not.toContain("Private supplier description");
    expect(serialized).not.toContain("sale-private-id");
    expect(input.aggregates.selectedPeriod.saleCount).toBe(1);
  });

  it("uses the rule-based answer when Gemini invents a naira amount", async () => {
    const generate = vi.fn().mockResolvedValue("Your sales were ₦999,999.00.");
    const result = await answerWithWorkSphereAi(
      "How much did I sell?",
      ledger,
      "day",
      "2026-12-07",
      generate,
    );

    expect(result).toEqual({
      answer: answerWorkSphere("How much did I sell?", ledger, "day", "2026-12-07"),
      source: "basic",
    });
  });

  it("accepts a Gemini answer that quotes only a supplied amount", async () => {
    const result = await answerWithWorkSphereAi(
      "How much did I sell?",
      ledger,
      "day",
      "2026-12-07",
      vi.fn().mockResolvedValue("You recorded ₦100,000.00 in sales."),
    );

    expect(result).toEqual({
      answer: "You recorded ₦100,000.00 in sales.",
      source: "gemini",
    });
  });

  it("uses basic answers when Gemini is disabled or fails", async () => {
    const generate = vi.fn().mockRejectedValue(new Error("quota"));
    const disabled = await answerWithWorkSphereAi(
      "How much did I sell?",
      ledger,
      "day",
      "2026-12-07",
      null,
    );
    const failed = await answerWithWorkSphereAi(
      "How much did I sell?",
      ledger,
      "day",
      "2026-12-07",
      generate,
    );

    expect(disabled.source).toBe("basic");
    expect(failed.source).toBe("basic");
  });
});
