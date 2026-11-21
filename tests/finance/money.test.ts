
import { describe, expect, it } from "vitest";
import {
  nairaToKobo,
  addKobo,
  subtractKobo,
  formatNaira,
} from "../../lib/finance/money";

describe("Money utilities", () => {
  describe("nairaToKobo", () => {
    it("converts whole naira to kobo", () => {
      expect(nairaToKobo("300")).toBe(30000);
    });

    it("converts decimal naira accurately", () => {
      expect(nairaToKobo("300.50")).toBe(30050);
    });

    it("handles one kobo correctly", () => {
      expect(nairaToKobo("0.01")).toBe(1);
    });

    it("handles zero correctly", () => {
      expect(nairaToKobo("0")).toBe(0);
      expect(nairaToKobo("0.00")).toBe(0);
    });

    it("rejects more than two decimal places", () => {
      expect(() => nairaToKobo("10.555")).toThrow();
    });

    it("rejects negative amounts", () => {
      expect(() => nairaToKobo("-300")).toThrow();
    });

    it("rejects malformed amounts", () => {
      expect(() => nairaToKobo("")).toThrow();
      expect(() => nairaToKobo("hello")).toThrow();
      expect(() => nairaToKobo("1.2.3")).toThrow();
    });

    it("rejects amounts exceeding the safe integer limit", () => {
      expect(() =>
        nairaToKobo("1000000000000000")
      ).toThrow();
    });
  });

  describe("addKobo", () => {
    it("adds monetary amounts accurately", () => {
      expect(addKobo(30000, 5000)).toBe(35000);
    });

    it("supports zero", () => {
      expect(addKobo(30000, 0)).toBe(30000);
    });

    it("rejects unsafe monetary results", () => {
      expect(() =>
        addKobo(Number.MAX_SAFE_INTEGER, 1)
      ).toThrow();
    });

    it("rejects invalid monetary inputs", () => {
      expect(() => addKobo(100, 1.5)).toThrow();
      expect(() => addKobo(100, Infinity)).toThrow();
    });
  });

  describe("subtractKobo", () => {
    it("subtracts monetary amounts accurately", () => {
      expect(subtractKobo(30000, 5000)).toBe(25000);
    });

    it("allows negative results", () => {
      expect(subtractKobo(1000, 2000)).toBe(-1000);
    });

    it("rejects unsafe monetary results", () => {
      expect(() =>
        subtractKobo(-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)
      ).toThrow();
    });
  });

  describe("formatNaira", () => {
    it("formats kobo as Nigerian naira", () => {
      expect(formatNaira(30000)).toContain("300.00");
      expect(formatNaira(30000)).toContain("₦");
    });

    it("formats large monetary amounts", () => {
      expect(formatNaira(12345678900)).toContain(
        "123,456,789.00"
      );
    });

    it("rejects invalid monetary amounts", () => {
      expect(() => formatNaira(1.5)).toThrow();
      expect(() => formatNaira(Infinity)).toThrow();
    });
  });
});
