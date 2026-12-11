import { describe, expect, it } from "vitest";
import {
  calculateDemoPlan,
  DEMO_DAILY_TARGET_KOBO,
  wholeNaira,
} from "../../lib/landing/demoMath";

describe("homepage demo calculations", () => {
  it("fills the bills in rent, electricity, then internet order", () => {
    const plan = calculateDemoPlan([500_000, 250_000]);

    expect(plan.bills.map(({ id, remainingKobo }) => ({ id, remainingKobo }))).toEqual([
      { id: "rent", remainingKobo: 0 },
      { id: "power", remainingKobo: 60_437 },
      { id: "internet", remainingKobo: 96_154 },
    ]);
    expect(plan.remainingToCoverKobo).toBe(156_591);
    expect(wholeNaira(plan.bills[1].remainingKobo)).toBe(604);
  });

  it("calculates each bill's rounded share of the daily target", () => {
    const plan = calculateDemoPlan([]);

    expect(plan.bills.map(({ targetPercent }) => targetPercent)).toEqual([3, 13, 2]);
  });

  it("reports the amount left after all bills and when the target is reached", () => {
    const plan = calculateDemoPlan([DEMO_DAILY_TARGET_KOBO]);

    expect(plan.targetReached).toBe(true);
    expect(plan.remainingToCoverKobo).toBe(0);
    expect(plan.leftAfterBillsKobo).toBe(4_093_409);
  });
});
