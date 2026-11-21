
import { describe, expect, it } from "vitest";
import { parseQuantity, QUANTITY_SCALE } from "../../lib/finance/sales";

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
});
