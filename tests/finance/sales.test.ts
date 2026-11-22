
import { describe, expect, it } from "vitest";
import {
  calculateDiscount,
  calculateFinalSaleTotal,
  calculateFixedDiscount,
  calculatePercentageDiscount,
  calculateSubtotal,
  parseQuantity,
  QUANTITY_SCALE,
} from "../../lib/finance/sales";

describe("Sales calculation engine", () => {
  describe("parseQuantity", () => {
    it("converts whole quantities correctly", () => {
      expect(parseQuantity("10", false)).toBe(100_000);
    });

    it("supports fractional quantities", () => {
      expect(parseQuantity("2.5", true)).toBe(25_000);
    });

    it("supports four decimal places", () => {
      expect(parseQuantity("3.7500", true)).toBe(37_500);
    });

    it("supports very small quantities", () => {
      expect(parseQuantity("0.0125", true)).toBe(125);
    });

    it("handles trailing decimal zeros", () => {
      expect(parseQuantity("2.5000", true)).toBe(2.5 * QUANTITY_SCALE);
    });

    it("rejects fractional quantities when disabled", () => {
      expect(() => parseQuantity("2.5", false)).toThrow(
        "whole-number quantity",
      );
    });

    it("allows whole quantities when fractional quantities are disabled", () => {
      expect(parseQuantity("25.0000", false)).toBe(250_000);
    });

    it("rejects zero", () => {
      expect(() => parseQuantity("0", true)).toThrow(
        "greater than zero",
      );
    });

    it("rejects negative quantities", () => {
      expect(() => parseQuantity("-2", true)).toThrow();
    });

    it("rejects more than four decimal places", () => {
      expect(() => parseQuantity("2.12345", true)).toThrow();
    });

    it("rejects malformed quantities", () => {
      expect(() => parseQuantity("abc", true)).toThrow();
      expect(() => parseQuantity("2..5", true)).toThrow();
      expect(() => parseQuantity("", true)).toThrow();
    });
  });


  describe("calculateSubtotal", () => {
    it("calculates whole-number sales correctly", () => {
      const quantity = parseQuantity("10", false);

      expect(calculateSubtotal(30_000, quantity)).toBe(300_000);
    });

    it("calculates fractional quantities correctly", () => {
      const quantity = parseQuantity("2.5", true);

      expect(calculateSubtotal(200_000, quantity)).toBe(500_000);
    });

    it("calculates very small quantities correctly", () => {
      const quantity = parseQuantity("0.0125", true);

      expect(calculateSubtotal(80_000, quantity)).toBe(1_000);
    });

    it("rounds half a kobo upward", () => {
      const quantity = parseQuantity("0.5", true);

      expect(calculateSubtotal(1, quantity)).toBe(1);
    });

    it("rounds amounts below half a kobo downward", () => {
      const quantity = parseQuantity("0.4999", true);

      expect(calculateSubtotal(1, quantity)).toBe(0);
    });

    it("rounds amounts above half a kobo upward", () => {
      const quantity = parseQuantity("0.5001", true);

      expect(calculateSubtotal(1, quantity)).toBe(1);
    });

    it("supports zero-priced items", () => {
      const quantity = parseQuantity("10", false);

      expect(calculateSubtotal(0, quantity)).toBe(0);
    });

    it("rejects negative unit prices", () => {
      expect(() => calculateSubtotal(-100, 10_000)).toThrow();
    });

    it("rejects non-integer unit prices", () => {
      expect(() => calculateSubtotal(100.5, 10_000)).toThrow();
    });

    it("rejects invalid quantities", () => {
      expect(() => calculateSubtotal(10_000, 0)).toThrow();
      expect(() => calculateSubtotal(10_000, -10_000)).toThrow();
      expect(() => calculateSubtotal(10_000, 1.5)).toThrow();
    });

    it("rejects subtotals exceeding the safe monetary limit", () => {
      expect(() =>
        calculateSubtotal(Number.MAX_SAFE_INTEGER, 20_000),
      ).toThrow("safe monetary limit");
    });
  });

  
  describe("calculatePercentageDiscount", () => {
    it("calculates a 5% discount correctly", () => {
      expect(calculatePercentageDiscount(3_000_000, 500)).toBe(150_000);
    });

    it("calculates a 10% discount correctly", () => {
      expect(calculatePercentageDiscount(1_000_000, 1_000)).toBe(100_000);
    });

    it("returns zero for a zero-percent discount", () => {
      expect(calculatePercentageDiscount(300_000, 0)).toBe(0);
    });

    it("supports a 100% discount", () => {
      expect(calculatePercentageDiscount(300_000, 10_000)).toBe(300_000);
    });

    it("rounds half a kobo upward", () => {
      expect(calculatePercentageDiscount(1, 5_000)).toBe(1);
    });

    it("rejects negative subtotals", () => {
      expect(() => calculatePercentageDiscount(-100, 500)).toThrow();
    });

    it("rejects invalid discount percentages", () => {
      expect(() => calculatePercentageDiscount(100_000, -100)).toThrow();
      expect(() => calculatePercentageDiscount(100_000, 10_001)).toThrow();
      expect(() => calculatePercentageDiscount(100_000, 5.5)).toThrow();
    });

    it("rejects unsafe monetary values", () => {
      expect(() =>
        calculatePercentageDiscount(Number.MAX_SAFE_INTEGER + 1, 500),
      ).toThrow();
    });
  });


  describe("calculateFixedDiscount", () => {
    it("calculates fixed discounts correctly", () => {
      expect(calculateFixedDiscount(3_000_000, 200_000)).toBe(200_000);
    });

    it("allows zero discounts", () => {
      expect(calculateFixedDiscount(300_000, 0)).toBe(0);
    });

    it("allows a discount equal to the subtotal", () => {
      expect(calculateFixedDiscount(300_000, 300_000)).toBe(300_000);
    });

    it("rejects discounts exceeding the subtotal", () => {
      expect(() => calculateFixedDiscount(300_000, 400_000)).toThrow(
        "cannot exceed",
      );
    });

    it("rejects negative discounts", () => {
      expect(() => calculateFixedDiscount(300_000, -100)).toThrow();
    });

    it("rejects negative subtotals", () => {
      expect(() => calculateFixedDiscount(-300_000, 100)).toThrow();
    });

    it("rejects non-integer discount amounts", () => {
      expect(() => calculateFixedDiscount(300_000, 100.5)).toThrow();
    });

    it("rejects unsafe monetary values", () => {
      expect(() =>
        calculateFixedDiscount(Number.MAX_SAFE_INTEGER + 1, 100),
      ).toThrow();
    });
  });

  describe("calculateDiscount", () => {
    it("calculates percentage discounts correctly", () => {
      expect(
        calculateDiscount(3_000_000, {
          type: "percentage",
          basisPoints: 500,
        }),
      ).toBe(150_000);
    });

    it("calculates fixed discounts correctly", () => {
      expect(
        calculateDiscount(3_000_000, {
          type: "fixed",
          amountKobo: 200_000,
        }),
      ).toBe(200_000);
    });

    it("rejects percentage discounts above 100%", () => {
      expect(() =>
        calculateDiscount(300_000, {
          type: "percentage",
          basisPoints: 10_001,
        }),
      ).toThrow();
    });

    it("rejects fixed discounts exceeding the subtotal", () => {
      expect(() =>
        calculateDiscount(300_000, {
          type: "fixed",
          amountKobo: 400_000,
        }),
      ).toThrow("cannot exceed");
    });
  });

  describe("calculateFinalSaleTotal", () => {
    it("calculates ordinary sales totals correctly", () => {
      expect(calculateFinalSaleTotal(3_000_000, 200_000)).toBe(2_800_000);
    });

    it("supports zero discount", () => {
      expect(calculateFinalSaleTotal(300_000, 0)).toBe(300_000);
    });

    it("supports full discount resulting in zero total", () => {
      expect(calculateFinalSaleTotal(300_000, 300_000)).toBe(0);
    });

    it("supports zero subtotal with zero discount", () => {
      expect(calculateFinalSaleTotal(0, 0)).toBe(0);
    });

    it("integrates with percentage discount calculations", () => {
      const subtotal = 3_000_000;
      const discount = calculatePercentageDiscount(subtotal, 500); // 5% = 150_000
      expect(calculateFinalSaleTotal(subtotal, discount)).toBe(2_850_000);
    });

    it("integrates with fixed discount calculations", () => {
      const subtotal = 500_000;
      const discount = calculateFixedDiscount(subtotal, 50_000);
      expect(calculateFinalSaleTotal(subtotal, discount)).toBe(450_000);
    });

    it("integrates with unified calculateDiscount dispatcher", () => {
      const subtotal = 1_000_000;
      const discount = calculateDiscount(subtotal, {
        type: "percentage",
        basisPoints: 1_000, // 10% = 100_000
      });
      expect(calculateFinalSaleTotal(subtotal, discount)).toBe(900_000);
    });

    it("rejects discounts exceeding the subtotal", () => {
      expect(() => calculateFinalSaleTotal(300_000, 400_000)).toThrow(
        "cannot exceed",
      );
    });

    it("rejects negative subtotal", () => {
      expect(() => calculateFinalSaleTotal(-100, 0)).toThrow();
    });

    it("rejects negative discount", () => {
      expect(() => calculateFinalSaleTotal(300_000, -100)).toThrow();
    });

    it("rejects non-integer decimal subtotal", () => {
      expect(() => calculateFinalSaleTotal(100.5, 50)).toThrow();
    });

    it("rejects non-integer decimal discount", () => {
      expect(() => calculateFinalSaleTotal(100, 50.5)).toThrow();
    });

    it("rejects unsafe integer subtotal", () => {
      expect(() =>
        calculateFinalSaleTotal(Number.MAX_SAFE_INTEGER + 1, 0),
      ).toThrow();
    });

    it("rejects unsafe integer discount", () => {
      expect(() =>
        calculateFinalSaleTotal(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1),
      ).toThrow();
    });
  });
});
