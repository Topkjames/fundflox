import { describe, expect, it } from "vitest";
import { dailyShareKobo, splitDailyIncome, type Target, type TargetPeriod } from "../../lib/pilot/targets";

const fixed = (name: string, naira: number, period: TargetPeriod, important = true): Target => ({
  id: name, name, important, kind: "fixed", amountKobo: naira * 100, period,
});

describe("daily target split", () => {
  it("matches the example in the FundFlox draft", () => {
    const targets: Target[] = [
      fixed("Shop Rent", 250_000, "year"),
      fixed("Electricity/Fuel", 40_000, "month"),
      fixed("Feeding", 50_000, "month"),
      fixed("Transport", 30_000, "month"),
      fixed("My Salary", 5_000, "day"),
      fixed("Printer target", 1_370, "day"),
      fixed("Shop maintenance", 3_000, "day"),
      { id: "Tithe", name: "Tithe", important: true, kind: "percent", percent: 10 },
    ];

    const split = splitDailyIncome(targets, 5_512_500);

    expect(split.funded.map((share) => share.amountKobo / 100)).toEqual(
      [685, 1335, 1670, 1000, 5000, 1370, 3000, 5512.5],
    );
    expect(split.queued).toEqual([]);
    expect(split.leftKobo).toBe(3_555_250);
  });

  it("rounds a weekly share up to the next ₦5", () => {
    expect(dailyShareKobo(fixed("Data", 1_000, "week"), 0)).toBe(14_500);
  });

  it("pays important targets first and queues the rest once ₦1,000 would not remain", () => {
    const split = splitDailyIncome(
      [
        fixed("Snacks", 4_000, "day", false),
        fixed("Rent", 10_000, "day"),
        fixed("Small", 100, "day", false),
      ],
      1_450_000,
    );

    expect(split.funded.map((share) => share.name)).toEqual(["Rent"]);
    expect(split.queued.map((share) => share.name)).toEqual(["Snacks", "Small"]);
    expect(split.leftKobo).toBe(450_000);
  });

  it("queues everything on a day with no money", () => {
    const split = splitDailyIncome([fixed("Rent", 685, "day")], 0);
    expect(split.queued).toHaveLength(1);
    expect(split.leftKobo).toBe(0);
  });
});
