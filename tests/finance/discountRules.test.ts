
import { describe, expect, it } from "vitest";
import {
  authorizeManualDiscount,
  authorizeRuleSelection,
  DiscountPermissions,
  DiscountRule,
  evaluateDiscountRulesForLineItem,
  getScopeKey,
  getScopePrecedence,
  isQuantityInRange,
  isRuleApplicableToScope,
  rangesOverlap,
  SaleLineContext,
  validateDiscountRule,
  validateRuleSet,
} from "../../lib/finance/discountRules";
import { parseQuantity, QUANTITY_SCALE } from "../../lib/finance/sales";

describe("Configurable Discount Rules Engine", () => {
  const basePermissions: DiscountPermissions = {
    canApplyConfiguredDiscounts: true,
    canApplyNonMatchingRules: true,
    canApplyManualDiscounts: true,
    maxManualDiscountBasisPoints: 2_000, // 20%
    maxManualDiscountKobo: 500_000,      // ₦5,000
  };

  const sampleContext: SaleLineContext = {
    catalogItemId: "service-printing",
    variantId: "variant-a4-color",
    categoryId: "cat-printing",
    quantityUnits: parseQuantity("100", false), // 100 * 10,000 = 1,000,000
    subtotalKobo: 3_000_000,                    // ₦30,000
  };

  describe("validateDiscountRule", () => {
    it("validates a compliant percentage discount rule", () => {
      const rule: DiscountRule = {
        id: "rule-1",
        name: "Bulk 10% Off",
        enabled: true,
        scope: { type: "catalogItem", catalogItemId: "item-1" },
        discount: { type: "percentage", basisPoints: 1_000 },
        minQuantityUnits: 10 * QUANTITY_SCALE,
        maxQuantityUnits: 50 * QUANTITY_SCALE,
      };

      expect(() => validateDiscountRule(rule)).not.toThrow();
    });

    it("validates a compliant fixed discount rule", () => {
      const rule: DiscountRule = {
        id: "rule-2",
        name: "₦2,000 Off",
        enabled: true,
        scope: { type: "business" },
        discount: { type: "fixed", amountKobo: 200_000 },
      };

      expect(() => validateDiscountRule(rule)).not.toThrow();
    });

    it("rejects an empty rule id or name", () => {
      expect(() =>
        validateDiscountRule({
          id: "",
          name: "Valid Name",
          enabled: true,
          scope: { type: "business" },
          discount: { type: "fixed", amountKobo: 10_000 },
        }),
      ).toThrow("non-empty string id");

      expect(() =>
        validateDiscountRule({
          id: "rule-id",
          name: "   ",
          enabled: true,
          scope: { type: "business" },
          discount: { type: "fixed", amountKobo: 10_000 },
        }),
      ).toThrow("non-empty string name");
    });

    it("rejects invalid scope identifiers", () => {
      expect(() =>
        validateDiscountRule({
          id: "r1",
          name: "Variant Rule",
          enabled: true,
          scope: { type: "variant", variantId: "" },
          discount: { type: "fixed", amountKobo: 10_000 },
        }),
      ).toThrow("non-empty variantId");

      expect(() =>
        validateDiscountRule({
          id: "r2",
          name: "Item Rule",
          enabled: true,
          scope: { type: "catalogItem", catalogItemId: "  " },
          discount: { type: "fixed", amountKobo: 10_000 },
        }),
      ).toThrow("non-empty catalogItemId");

      expect(() =>
        validateDiscountRule({
          id: "r3",
          name: "Category Rule",
          enabled: true,
          scope: { type: "category", categoryId: "" },
          discount: { type: "fixed", amountKobo: 10_000 },
        }),
      ).toThrow("non-empty categoryId");
    });

    it("rejects invalid quantity bounds", () => {
      expect(() =>
        validateDiscountRule({
          id: "r1",
          name: "Rule",
          enabled: true,
          scope: { type: "business" },
          discount: { type: "fixed", amountKobo: 10_000 },
          minQuantityUnits: -100,
        }),
      ).toThrow("positive safe integer");

      expect(() =>
        validateDiscountRule({
          id: "r2",
          name: "Rule",
          enabled: true,
          scope: { type: "business" },
          discount: { type: "fixed", amountKobo: 10_000 },
          minQuantityUnits: 100 * QUANTITY_SCALE,
          maxQuantityUnits: 50 * QUANTITY_SCALE,
        }),
      ).toThrow("minQuantityUnits cannot be greater than maxQuantityUnits");
    });

    it("rejects invalid discount inputs", () => {
      expect(() =>
        validateDiscountRule({
          id: "r1",
          name: "Rule",
          enabled: true,
          scope: { type: "business" },
          discount: { type: "percentage", basisPoints: 10_001 },
        }),
      ).toThrow("between 0 and 10,000");

      expect(() =>
        validateDiscountRule({
          id: "r2",
          name: "Rule",
          enabled: true,
          scope: { type: "business" },
          discount: { type: "fixed", amountKobo: -500 },
        }),
      ).toThrow("non-negative safe integer");
    });
  });

  describe("rangesOverlap & validateRuleSet", () => {
    it("recognizes non-overlapping ranges under the same scope", () => {
      const ruleA: DiscountRule = {
        id: "r1",
        name: "1-50 Tier",
        enabled: true,
        scope: { type: "category", categoryId: "cat-1" },
        discount: { type: "percentage", basisPoints: 500 },
        minQuantityUnits: 1 * QUANTITY_SCALE,
        maxQuantityUnits: 50 * QUANTITY_SCALE,
      };

      const ruleB: DiscountRule = {
        id: "r2",
        name: "51-100 Tier",
        enabled: true,
        scope: { type: "category", categoryId: "cat-1" },
        discount: { type: "percentage", basisPoints: 1_000 },
        minQuantityUnits: 51 * QUANTITY_SCALE,
        maxQuantityUnits: 100 * QUANTITY_SCALE,
      };

      expect(rangesOverlap(ruleA, ruleB)).toBe(false);
      expect(() => validateRuleSet([ruleA, ruleB])).not.toThrow();
    });

    it("rejects overlapping quantity ranges under the same scope", () => {
      const ruleA: DiscountRule = {
        id: "r1",
        name: "1-50 Tier",
        enabled: true,
        scope: { type: "catalogItem", catalogItemId: "item-print" },
        discount: { type: "percentage", basisPoints: 500 },
        minQuantityUnits: 1 * QUANTITY_SCALE,
        maxQuantityUnits: 50 * QUANTITY_SCALE,
      };

      const ruleB: DiscountRule = {
        id: "r2",
        name: "30-100 Tier",
        enabled: true,
        scope: { type: "catalogItem", catalogItemId: "item-print" },
        discount: { type: "percentage", basisPoints: 1_000 },
        minQuantityUnits: 30 * QUANTITY_SCALE,
        maxQuantityUnits: 100 * QUANTITY_SCALE,
      };

      expect(rangesOverlap(ruleA, ruleB)).toBe(true);
      expect(() => validateRuleSet([ruleA, ruleB])).toThrow(
        "overlapping quantity ranges for the same scope",
      );
    });

    it("rejects overlapping open-ended quantity ranges", () => {
      const ruleA: DiscountRule = {
        id: "r1",
        name: "1-50 Tier",
        enabled: true,
        scope: { type: "business" },
        discount: { type: "percentage", basisPoints: 500 },
        minQuantityUnits: 1 * QUANTITY_SCALE,
        maxQuantityUnits: 50 * QUANTITY_SCALE,
      };

      const ruleB: DiscountRule = {
        id: "r2",
        name: "50+ Tier",
        enabled: true,
        scope: { type: "business" },
        discount: { type: "percentage", basisPoints: 1_000 },
        minQuantityUnits: 50 * QUANTITY_SCALE, // Overlaps at exactly 50!
      };

      expect(rangesOverlap(ruleA, ruleB)).toBe(true);
      expect(() => validateRuleSet([ruleA, ruleB])).toThrow("overlapping quantity ranges");
    });

    it("allows overlapping ranges across different scopes", () => {
      const itemRule: DiscountRule = {
        id: "r1",
        name: "Item 1-100",
        enabled: true,
        scope: { type: "catalogItem", catalogItemId: "item-1" },
        discount: { type: "percentage", basisPoints: 500 },
        minQuantityUnits: 1 * QUANTITY_SCALE,
        maxQuantityUnits: 100 * QUANTITY_SCALE,
      };

      const businessRule: DiscountRule = {
        id: "r2",
        name: "Business 1-100",
        enabled: true,
        scope: { type: "business" },
        discount: { type: "percentage", basisPoints: 300 },
        minQuantityUnits: 1 * QUANTITY_SCALE,
        maxQuantityUnits: 100 * QUANTITY_SCALE,
      };

      // Different scope targets are resolved by scope precedence, not rejected
      expect(getScopeKey(itemRule.scope)).not.toBe(getScopeKey(businessRule.scope));
      expect(() => validateRuleSet([itemRule, businessRule])).not.toThrow();
    });

    it("ignores disabled rules during overlap validation", () => {
      const activeRule: DiscountRule = {
        id: "r1",
        name: "Active 1-100",
        enabled: true,
        scope: { type: "business" },
        discount: { type: "percentage", basisPoints: 500 },
        minQuantityUnits: 1 * QUANTITY_SCALE,
        maxQuantityUnits: 100 * QUANTITY_SCALE,
      };

      const disabledLegacyRule: DiscountRule = {
        id: "r2",
        name: "Legacy 50-150 (Disabled)",
        enabled: false,
        scope: { type: "business" },
        discount: { type: "percentage", basisPoints: 800 },
        minQuantityUnits: 50 * QUANTITY_SCALE,
        maxQuantityUnits: 150 * QUANTITY_SCALE,
      };

      expect(() => validateRuleSet([activeRule, disabledLegacyRule])).not.toThrow();
    });
  });

  describe("Scope Applicability & Precedence", () => {
    it("reports correct precedence ranks", () => {
      expect(getScopePrecedence({ type: "variant", variantId: "v1" })).toBe(4);
      expect(getScopePrecedence({ type: "catalogItem", catalogItemId: "i1" })).toBe(3);
      expect(getScopePrecedence({ type: "category", categoryId: "c1" })).toBe(2);
      expect(getScopePrecedence({ type: "business" })).toBe(1);
    });

    it("matches variant scope only when variantId matches", () => {
      const variantRule: DiscountRule = {
        id: "r1",
        name: "Variant",
        enabled: true,
        scope: { type: "variant", variantId: "variant-a4-color" },
        discount: { type: "percentage", basisPoints: 500 },
      };

      expect(isRuleApplicableToScope(variantRule, sampleContext)).toBe(true);

      expect(
        isRuleApplicableToScope(variantRule, {
          ...sampleContext,
          variantId: "variant-a4-bw",
        }),
      ).toBe(false);

      expect(
        isRuleApplicableToScope(variantRule, {
          ...sampleContext,
          variantId: undefined,
        }),
      ).toBe(false);
    });

    it("matches catalogItem scope for any variant of the item", () => {
      const itemRule: DiscountRule = {
        id: "r1",
        name: "Item",
        enabled: true,
        scope: { type: "catalogItem", catalogItemId: "service-printing" },
        discount: { type: "percentage", basisPoints: 500 },
      };

      expect(isRuleApplicableToScope(itemRule, sampleContext)).toBe(true);
      expect(
        isRuleApplicableToScope(itemRule, {
          ...sampleContext,
          variantId: "another-variant",
        }),
      ).toBe(true);
      expect(
        isRuleApplicableToScope(itemRule, {
          ...sampleContext,
          catalogItemId: "service-scanning",
        }),
      ).toBe(false);
    });

    it("matches category scope for items in that category", () => {
      const categoryRule: DiscountRule = {
        id: "r1",
        name: "Category",
        enabled: true,
        scope: { type: "category", categoryId: "cat-printing" },
        discount: { type: "percentage", basisPoints: 500 },
      };

      expect(isRuleApplicableToScope(categoryRule, sampleContext)).toBe(true);
      expect(
        isRuleApplicableToScope(categoryRule, {
          ...sampleContext,
          categoryId: "cat-retail",
        }),
      ).toBe(false);
      expect(
        isRuleApplicableToScope(categoryRule, {
          ...sampleContext,
          categoryId: undefined,
        }),
      ).toBe(false);
    });

    it("matches business scope for any line item", () => {
      const businessRule: DiscountRule = {
        id: "r1",
        name: "Storewide",
        enabled: true,
        scope: { type: "business" },
        discount: { type: "percentage", basisPoints: 500 },
      };

      expect(isRuleApplicableToScope(businessRule, sampleContext)).toBe(true);
      expect(
        isRuleApplicableToScope(businessRule, {
          catalogItemId: "unrelated",
          quantityUnits: 10_000,
          subtotalKobo: 100_000,
        }),
      ).toBe(true);
    });
  });

  describe("isQuantityInRange", () => {
    const rule: DiscountRule = {
      id: "r1",
      name: "10 to 50 Units",
      enabled: true,
      scope: { type: "business" },
      discount: { type: "percentage", basisPoints: 500 },
      minQuantityUnits: 10 * QUANTITY_SCALE,
      maxQuantityUnits: 50 * QUANTITY_SCALE,
    };

    it("matches quantities within the inclusive range", () => {
      expect(isQuantityInRange(rule, 10 * QUANTITY_SCALE)).toBe(true); // Exact min
      expect(isQuantityInRange(rule, 25 * QUANTITY_SCALE)).toBe(true); // Midpoint
      expect(isQuantityInRange(rule, 50 * QUANTITY_SCALE)).toBe(true); // Exact max
    });

    it("rejects quantities outside the range", () => {
      expect(isQuantityInRange(rule, 9 * QUANTITY_SCALE)).toBe(false);
      expect(isQuantityInRange(rule, 51 * QUANTITY_SCALE)).toBe(false);
    });

    it("supports open-ended minimum and maximum bounds", () => {
      const minOnly: DiscountRule = {
        ...rule,
        maxQuantityUnits: undefined,
      };
      expect(isQuantityInRange(minOnly, 9 * QUANTITY_SCALE)).toBe(false);
      expect(isQuantityInRange(minOnly, 10 * QUANTITY_SCALE)).toBe(true);
      expect(isQuantityInRange(minOnly, 10_000 * QUANTITY_SCALE)).toBe(true);

      const maxOnly: DiscountRule = {
        ...rule,
        minQuantityUnits: undefined,
      };
      expect(isQuantityInRange(maxOnly, 1 * QUANTITY_SCALE)).toBe(true);
      expect(isQuantityInRange(maxOnly, 50 * QUANTITY_SCALE)).toBe(true);
      expect(isQuantityInRange(maxOnly, 51 * QUANTITY_SCALE)).toBe(false);
    });

    it("rejects invalid quantity units", () => {
      expect(() => isQuantityInRange(rule, 0)).toThrow("positive safe integer");
      expect(() => isQuantityInRange(rule, -100)).toThrow();
      expect(() => isQuantityInRange(rule, 10.5)).toThrow();
    });
  });

  describe("evaluateDiscountRulesForLineItem (Option C Selector Visibility & Validation)", () => {
    const variantRule: DiscountRule = {
      id: "rule-variant",
      name: "Variant Specific (100+)",
      enabled: true,
      scope: { type: "variant", variantId: "variant-a4-color" },
      discount: { type: "percentage", basisPoints: 1_500 }, // 15%
      minQuantityUnits: 100 * QUANTITY_SCALE,
    };

    const itemRule: DiscountRule = {
      id: "rule-item",
      name: "Printing Item Bulk (50+)",
      enabled: true,
      scope: { type: "catalogItem", catalogItemId: "service-printing" },
      discount: { type: "percentage", basisPoints: 1_000 }, // 10%
      minQuantityUnits: 50 * QUANTITY_SCALE,
    };

    const categoryRule: DiscountRule = {
      id: "rule-category",
      name: "Printing Category (10+)",
      enabled: true,
      scope: { type: "category", categoryId: "cat-printing" },
      discount: { type: "percentage", basisPoints: 500 }, // 5%
      minQuantityUnits: 10 * QUANTITY_SCALE,
    };

    const differentItemRule: DiscountRule = {
      id: "rule-different-item",
      name: "Graphic Design Hourly",
      enabled: true,
      scope: { type: "catalogItem", catalogItemId: "service-design" },
      discount: { type: "percentage", basisPoints: 2_000 }, // 20%
      minQuantityUnits: 5 * QUANTITY_SCALE,
    };

    const businessRule: DiscountRule = {
      id: "rule-business",
      name: "Storewide Any Qty",
      enabled: true,
      scope: { type: "business" },
      discount: { type: "fixed", amountKobo: 200_000 }, // ₦2,000 fixed
    };

    const disabledRule: DiscountRule = {
      id: "rule-disabled",
      name: "Disabled Rule",
      enabled: false,
      scope: { type: "business" },
      discount: { type: "percentage", basisPoints: 2_000 },
    };

    const allRules = [
      variantRule,
      itemRule,
      categoryRule,
      differentItemRule,
      businessRule,
      disabledRule,
    ];

    it("displays ALL enabled rules in the business, including rules with different scopes", () => {
      const evaluations = evaluateDiscountRulesForLineItem(allRules, sampleContext);

      // Disabled rule must be excluded
      expect(evaluations.find((e) => e.rule.id === "rule-disabled")).toBeUndefined();

      // All 5 enabled rules must be visible in the selector
      expect(evaluations).toHaveLength(5);

      // Verify different-item rule is visible but flagged as non-applicable scope
      const diffItemEval = evaluations.find((e) => e.rule.id === "rule-different-item");
      expect(diffItemEval).toBeDefined();
      expect(diffItemEval?.isApplicableScope).toBe(false);
      expect(diffItemEval?.isBestMatch).toBe(false);
    });

    it("calculates all five attributes independently for each rule", () => {
      const evaluations = evaluateDiscountRulesForLineItem(allRules, sampleContext);

      for (const ev of evaluations) {
        expect(typeof ev.isApplicableScope).toBe("boolean");
        expect(typeof ev.matchesQuantity).toBe("boolean");
        expect(typeof ev.isBestMatch).toBe("boolean");
        expect(["valid", "exceeds_subtotal"]).toContain(ev.validationStatus);
      }
    });

    it("highlights the single best applicable quantity-matching rule", () => {
      const evaluations = evaluateDiscountRulesForLineItem(allRules, sampleContext);

      // Best match must be variant rule (rank 4, matches quantity 100)
      const bestMatch = evaluations.find((e) => e.isBestMatch);
      expect(bestMatch).toBeDefined();
      expect(bestMatch?.rule.id).toBe("rule-variant");
      expect(bestMatch?.isApplicableScope).toBe(true);
      expect(bestMatch?.matchesQuantity).toBe(true);
      expect(bestMatch?.validationStatus).toBe("valid");

      // Verify best match is sorted to top
      expect(evaluations[0].rule.id).toBe("rule-variant");

      // 15% of ₦30,000 (3,000,000 kobo) = 450,000 kobo
      expect(bestMatch?.potentialDiscountKobo).toBe(450_000);
    });

    it("handles fixed discount exceeding subtotal without crashing the selector", () => {
      // Sale line subtotal is ₦3,000 (300,000 kobo)
      // Fixed discount rule is ₦5,000 (500,000 kobo)
      const exceedingFixedRule: DiscountRule = {
        id: "rule-big-fixed",
        name: "₦5,000 Voucher",
        enabled: true,
        scope: { type: "catalogItem", catalogItemId: "service-printing" },
        discount: { type: "fixed", amountKobo: 500_000 },
        minQuantityUnits: 1 * QUANTITY_SCALE,
      };

      const smallContext: SaleLineContext = {
        ...sampleContext,
        quantityUnits: parseQuantity("10", false),
        subtotalKobo: 300_000, // ₦3,000
      };

      const evaluations = evaluateDiscountRulesForLineItem(
        [exceedingFixedRule, businessRule],
        smallContext,
      );

      // Selector does not crash!
      expect(evaluations).toHaveLength(2);

      const fixedEval = evaluations.find((e) => e.rule.id === "rule-big-fixed");
      expect(fixedEval).toBeDefined();
      expect(fixedEval?.validationStatus).toBe("exceeds_subtotal");
      expect(fixedEval?.potentialDiscountKobo).toBeNull(); // Never silently caps!

      // An exceeding discount can NEVER become the best match
      expect(fixedEval?.isBestMatch).toBe(false);

      // Business rule with ₦2,000 discount (<= ₦3,000 subtotal) is valid
      const bizEval = evaluations.find((e) => e.rule.id === "rule-business");
      expect(bizEval?.validationStatus).toBe("valid");
      expect(bizEval?.potentialDiscountKobo).toBe(200_000);
      expect(bizEval?.isBestMatch).toBe(true);
    });

    it("returns valid status when fixed discount is within line subtotal", () => {
      const fixedRule: DiscountRule = {
        id: "rule-fixed-1000",
        name: "₦1,000 Off",
        enabled: true,
        scope: { type: "business" },
        discount: { type: "fixed", amountKobo: 100_000 },
      };

      const evaluations = evaluateDiscountRulesForLineItem([fixedRule], sampleContext);
      expect(evaluations[0].validationStatus).toBe("valid");
      expect(evaluations[0].potentialDiscountKobo).toBe(100_000);
    });

    it("sorts evaluations deterministically: best match, applicable before non-applicable, precedence, minQty, name", () => {
      const evaluations = evaluateDiscountRulesForLineItem(allRules, sampleContext);

      // 1. First item is best match
      expect(evaluations[0].isBestMatch).toBe(true);

      // 2. All applicable scope rules come before non-applicable scope rules
      const firstNonApplicableIndex = evaluations.findIndex((e) => !e.isApplicableScope);
      const lastApplicableIndex = evaluations.reduce(
        (last, e, idx) => (e.isApplicableScope ? idx : last),
        -1,
      );

      expect(firstNonApplicableIndex).toBeGreaterThan(lastApplicableIndex);
    });

    it("rejects malformed rules in the rule set upfront", () => {
      const malformedRule = {
        id: "bad",
        name: "Bad",
        enabled: true,
        scope: { type: "business" as const },
        discount: { type: "percentage" as const, basisPoints: 20_000 }, // > 10,000!
      };

      expect(() =>
        evaluateDiscountRulesForLineItem([malformedRule], sampleContext),
      ).toThrow("between 0 and 10,000 basis points");
    });

    it("rejects invalid sale line context", () => {
      expect(() =>
        evaluateDiscountRulesForLineItem(allRules, {
          ...sampleContext,
          catalogItemId: "",
        }),
      ).toThrow("non-empty catalogItemId");

      expect(() =>
        evaluateDiscountRulesForLineItem(allRules, {
          ...sampleContext,
          quantityUnits: -10,
        }),
      ).toThrow("positive safe integer");

      expect(() =>
        evaluateDiscountRulesForLineItem(allRules, {
          ...sampleContext,
          subtotalKobo: -100,
        }),
      ).toThrow("non-negative safe integer");
    });
  });

  describe("authorizeRuleSelection (Independent Validation)", () => {
    const matchingRule: DiscountRule = {
      id: "rule-match",
      name: "100+ Bulk 10%",
      enabled: true,
      scope: { type: "catalogItem", catalogItemId: "service-printing" },
      discount: { type: "percentage", basisPoints: 1_000 }, // 10%
      minQuantityUnits: 100 * QUANTITY_SCALE,
    };

    const nonMatchingRule: DiscountRule = {
      id: "rule-nonmatch",
      name: "500+ Bulk 20%",
      enabled: true,
      scope: { type: "catalogItem", catalogItemId: "service-printing" },
      discount: { type: "percentage", basisPoints: 2_000 }, // 20%
      minQuantityUnits: 500 * QUANTITY_SCALE,
    };

    const fixedRule: DiscountRule = {
      id: "rule-fixed",
      name: "₦2,000 Off",
      enabled: true,
      scope: { type: "catalogItem", catalogItemId: "service-printing" },
      discount: { type: "fixed", amountKobo: 200_000 },
    };

    it("authorizes a matching rule for permitted employee", () => {
      const discountKobo = authorizeRuleSelection(
        matchingRule,
        sampleContext,
        basePermissions,
      );

      // 10% of 3,000,000 = 300,000 kobo
      expect(discountKobo).toBe(300_000);
    });

    it("applies fixed discount once per line regardless of quantity", () => {
      const discountKobo = authorizeRuleSelection(
        fixedRule,
        sampleContext,
        basePermissions,
      );

      expect(discountKobo).toBe(200_000);
    });

    it("rejects fixed discount when it exceeds line subtotal", () => {
      const smallSubtotalContext: SaleLineContext = {
        ...sampleContext,
        subtotalKobo: 100_000, // ₦1,000 subtotal, smaller than ₦2,000 fixed discount
      };

      expect(() =>
        authorizeRuleSelection(fixedRule, smallSubtotalContext, basePermissions),
      ).toThrow("Discount cannot exceed the sales subtotal.");
    });

    it("authorizes non-matching quantity rule when employee has canApplyNonMatchingRules", () => {
      const discountKobo = authorizeRuleSelection(
        nonMatchingRule,
        sampleContext, // quantity is 100, rule requires 500
        {
          ...basePermissions,
          canApplyNonMatchingRules: true,
        },
      );

      // 20% of 3,000,000 = 600,000 kobo
      expect(discountKobo).toBe(600_000);
    });

    it("rejects non-matching quantity rule when employee lacks canApplyNonMatchingRules", () => {
      expect(() =>
        authorizeRuleSelection(nonMatchingRule, sampleContext, {
          ...basePermissions,
          canApplyNonMatchingRules: false,
        }),
      ).toThrow("outside the matching quantity range");
    });

    it("rejects selection when employee lacks canApplyConfiguredDiscounts", () => {
      expect(() =>
        authorizeRuleSelection(matchingRule, sampleContext, {
          ...basePermissions,
          canApplyConfiguredDiscounts: false,
        }),
      ).toThrow("not authorised to apply discount rules");
    });

    it("rejects a disabled discount rule even if passed directly", () => {
      const disabled: DiscountRule = {
        ...matchingRule,
        enabled: false,
      };

      expect(() =>
        authorizeRuleSelection(disabled, sampleContext, basePermissions),
      ).toThrow("Cannot apply a disabled discount rule.");
    });

    it("rejects a rule that does not apply to this catalogue item", () => {
      const wrongScopeRule: DiscountRule = {
        ...matchingRule,
        scope: { type: "catalogItem", catalogItemId: "different-item" },
      };

      expect(() =>
        authorizeRuleSelection(wrongScopeRule, sampleContext, basePermissions),
      ).toThrow("does not apply to this catalogue item");
    });

    it("independently validates rule validity and throws if rule is malformed", () => {
      const malformedRule = {
        id: "bad",
        name: "Bad",
        enabled: true,
        scope: { type: "business" as const },
        discount: { type: "fixed" as const, amountKobo: -100 },
      };

      expect(() =>
        authorizeRuleSelection(malformedRule, sampleContext, basePermissions),
      ).toThrow("non-negative safe integer in kobo");
    });
  });

  describe("authorizeManualDiscount", () => {
    it("authorizes a valid percentage manual discount within limits", () => {
      const discountKobo = authorizeManualDiscount(
        { type: "percentage", basisPoints: 1_500 }, // 15% <= 20% limit
        3_000_000,
        basePermissions,
      );

      expect(discountKobo).toBe(450_000);
    });

    it("authorizes a valid fixed manual discount within limits", () => {
      const discountKobo = authorizeManualDiscount(
        { type: "fixed", amountKobo: 400_000 }, // ₦4,000 <= ₦5,000 limit
        3_000_000,
        basePermissions,
      );

      expect(discountKobo).toBe(400_000);
    });

    it("rejects manual discount when employee lacks canApplyManualDiscounts", () => {
      expect(() =>
        authorizeManualDiscount(
          { type: "percentage", basisPoints: 500 },
          1_000_000,
          { ...basePermissions, canApplyManualDiscounts: false },
        ),
      ).toThrow("not authorised to apply manual discounts");
    });

    it("rejects percentage manual discount exceeding maxManualDiscountBasisPoints", () => {
      expect(() =>
        authorizeManualDiscount(
          { type: "percentage", basisPoints: 2_500 }, // 25% > 20% limit
          1_000_000,
          basePermissions,
        ),
      ).toThrow("exceeds the maximum authorised limit");
    });

    it("rejects fixed manual discount exceeding maxManualDiscountKobo", () => {
      expect(() =>
        authorizeManualDiscount(
          { type: "fixed", amountKobo: 600_000 }, // ₦6,000 > ₦5,000 limit
          3_000_000,
          basePermissions,
        ),
      ).toThrow("exceeds the maximum authorised limit");
    });

    it("rejects fixed manual discount exceeding subtotal even if within permission limit", () => {
      // Permission allows up to ₦5,000, but subtotal is only ₦2,000 (200,000 kobo)
      expect(() =>
        authorizeManualDiscount(
          { type: "fixed", amountKobo: 300_000 }, // ₦3,000 > ₦2,000 subtotal
          200_000,
          basePermissions,
        ),
      ).toThrow("Discount cannot exceed the sales subtotal.");
    });

    it("rejects invalid monetary or basis point inputs", () => {
      expect(() =>
        authorizeManualDiscount(
          { type: "percentage", basisPoints: -100 },
          1_000_000,
          basePermissions,
        ),
      ).toThrow("between 0% and 100%");

      expect(() =>
        authorizeManualDiscount(
          { type: "percentage", basisPoints: 10_001 },
          1_000_000,
          basePermissions,
        ),
      ).toThrow("between 0% and 100%");

      expect(() =>
        authorizeManualDiscount(
          { type: "fixed", amountKobo: -500 },
          1_000_000,
          basePermissions,
        ),
      ).toThrow("non-negative safe integer");

      expect(() =>
        authorizeManualDiscount(
          { type: "fixed", amountKobo: 100 },
          -500,
          basePermissions,
        ),
      ).toThrow("non-negative safe integer");
    });
  });
});
