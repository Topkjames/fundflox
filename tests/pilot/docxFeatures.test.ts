import { describe, expect, it } from "vitest";
import {
  allocateSundayBreakReserve,
  buildDayComparisonReply,
  calculateFundSummary,
  groupEntriesByMonthAndWeek,
  isCreditOverdue,
} from "../../lib/pilot/docxFeatures";
import { createEmptyLedger } from "../../lib/pilot/ledger";
import { splitDailyIncome, type Target } from "../../lib/pilot/targets";

describe("docxFeatures", () => {
  it("calculates Fund Summary with extra above daily target", () => {
    const targets: Target[] = [
      { id: "rent", name: "Shop Rent", important: true, kind: "fixed", amountKobo: 68_500, period: "day" },
    ];
    const split = splitDailyIncome(targets, 5_512_500);
    const summary = calculateFundSummary(split, 5_512_500, 5_000_000);

    expect(summary.leftAfterTargetsKobo).toBe(5_444_000);
    expect(summary.extraAboveTargetKobo).toBe(512_500);
    expect(summary.baseUnallocatedKobo).toBe(4_931_500);
    expect(Number((summary.targetsPercent + summary.leftPercent).toFixed(2))).toBe(100);
  });

  it("allocates working-day surplus toward Sunday break-day share until full", () => {
    const alloc = allocateSundayBreakReserve(100_000, 68_500);
    expect(alloc.allocatedToSundayKobo).toBe(68_500);
    expect(alloc.remainingForSundayKobo).toBe(0);
    expect(alloc.leftAfterSundayKobo).toBe(31_500);
  });

  it("groups target history entries into 7-day weeks and monthly totals", () => {
    const entries = Array.from({ length: 10 }, (_, idx) => ({
      date: `2027-01-${String(idx + 1).padStart(2, "0")}`,
      amountKobo: 68_500,
    }));
    const months = groupEntriesByMonthAndWeek(entries);
    expect(months).toHaveLength(1);
    expect(months[0].monthLabel).toBe("January");
    expect(months[0].weeks).toHaveLength(2);
    expect(months[0].weeks[0].totalKobo).toBe(479_500);
    expect(months[0].totalKobo).toBe(685_000);
  });

  it("marks unpaid credit overdue after 3 days", () => {
    expect(isCreditOverdue("2027-01-01", "2027-01-03", 200_000)).toBe(false);
    expect(isCreditOverdue("2027-01-01", "2027-01-04", 200_000)).toBe(true);
    expect(isCreditOverdue("2027-01-01", "2027-01-10", 0)).toBe(false);
  });

  it("compares Monday sales against last Monday", () => {
    const ledger = {
      ...createEmptyLedger(),
      sales: [
        {
          id: "s1",
          date: "2026-12-21",
          description: "Prev Monday",
          category: "Sales",
          totalKobo: 1_000_000,
          payments: [{ id: "p1", date: "2026-12-21", amountKobo: 1_000_000, method: "cash" as const }],
        },
        {
          id: "s2",
          date: "2026-12-28",
          description: "This Monday",
          category: "Sales",
          totalKobo: 500_000,
          payments: [{ id: "p2", date: "2026-12-28", amountKobo: 300_000, method: "cash" as const }],
        },
      ],
    };
    const reply = buildDayComparisonReply(ledger, "2026-12-28");
    expect(reply).toContain("last Monday's sales");
    expect(reply).toContain("50% lower");
    expect(reply).toContain("within 3 days");
  });
});
