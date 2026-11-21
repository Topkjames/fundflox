
import { describe, expect, it } from "vitest";
import {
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

});
