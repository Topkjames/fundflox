import { describe, expect, it } from "vitest";
import { resolveInitialPayment } from "../../lib/pilot/initialPayment";

describe("initial payment choices", () => {
  it("maps paid in full to the total", () => {
    expect(resolveInitialPayment("full", 500_000, null)).toBe(500_000);
  });

  it("maps not paid yet to no initial payment", () => {
    expect(resolveInitialPayment("unpaid", 500_000, null)).toBeNull();
  });

  it("maps paid part to the entered amount", () => {
    expect(resolveInitialPayment("part", 500_000, 125_000)).toBe(125_000);
  });

  it.each([
    [null, "Enter how much was paid now."],
    [0, "The amount paid now must be greater than zero."],
    [500_000, "The amount paid now must be less than the total amount."],
    [600_000, "The amount paid now must be less than the total amount."],
    [125_000.5, "Enter how much was paid now."],
  ] as const)(
    "rejects an invalid partial payment amount: %s",
    (partialPaymentKobo, errorMessage) => {
      expect(() => resolveInitialPayment("part", 500_000, partialPaymentKobo)).toThrow(errorMessage);
    },
  );
});
