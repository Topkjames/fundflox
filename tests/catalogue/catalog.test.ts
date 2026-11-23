import { describe, expect, it } from "vitest";
import {
  canItemBeSold,
  CatalogItem,
  CatalogVariant,
  Category,
  createSaleLineSnapshot,
  resolveItemUnitPrice,
  SaleLineSnapshot,
  snapshotToSaleLineContext,
  validateBusinessConsistency,
  validateCatalogItem,
  validateCatalogVariant,
  validateCategory,
} from "../../lib/catalogue/catalog";
import {
  authorizeRuleSelection,
  DiscountPermissions,
  DiscountRule,
  evaluateDiscountRulesForLineItem,
} from "../../lib/finance/discountRules";
import { QUANTITY_SCALE } from "../../lib/finance/sales";

describe("Sales Catalogue Foundation", () => {
  const businessId = "biz-123";

  const sampleCategory: Category = {
    id: "cat-printing",
    businessId,
    name: "Printing Services",
    description: "All printing and copying services",
    status: "active",
  };

  const sampleProductItem: CatalogItem = {
    id: "item-a4-paper",
    businessId,
    name: "A4 Plain Paper Pack",
    type: "product",
    description: "500 sheets 80gsm plain paper",
    categoryId: "cat-printing",
    hasVariants: false,
    allowFractionalQuantity: false,
    unitPriceKobo: 350_000, // ₦3,500
    status: "active",
  };

  const sampleServiceItem: CatalogItem = {
    id: "item-design",
    businessId,
    name: "Graphic Design Consultation",
    type: "service",
    description: "Hourly graphic design",
    hasVariants: false,
    allowFractionalQuantity: true, // Fractional hours allowed
    unitPriceKobo: 1_000_000,      // ₦10,000 / hour
    status: "active",
  };

  const sampleItemWithVariants: CatalogItem = {
    id: "item-color-print",
    businessId,
    name: "Color Printing",
    type: "service",
    categoryId: "cat-printing",
    hasVariants: true,
    allowFractionalQuantity: false,
    status: "active",
  };

  const variantPlain: CatalogVariant = {
    id: "var-plain",
    businessId,
    catalogItemId: "item-color-print",
    name: "A4 - Plain Paper",
    unitPriceKobo: 30_000, // ₦300
    sku: "PRN-A4-PLN",
    status: "active",
  };

  const variantGlossy: CatalogVariant = {
    id: "var-glossy",
    businessId,
    catalogItemId: "item-color-print",
    name: "A4 - Glossy Photo Paper",
    unitPriceKobo: 75_000, // ₦750
    sku: "PRN-A4-GLS",
    status: "active",
  };

  describe("Entity Validation", () => {
    it("validates a compliant category", () => {
      expect(() => validateCategory(sampleCategory)).not.toThrow();
    });

    it("rejects category with empty fields or invalid status", () => {
      expect(() =>
        validateCategory({ ...sampleCategory, id: "" }),
      ).toThrow("non-empty string id");

      expect(() =>
        validateCategory({ ...sampleCategory, businessId: "   " }),
      ).toThrow("non-empty string businessId");

      expect(() =>
        validateCategory({ ...sampleCategory, name: "" }),
      ).toThrow("non-empty string name");

      expect(() =>
        validateCategory({ ...sampleCategory, status: "unknown" as unknown as Category["status"] }),
      ).toThrow("Category status must be");
    });

    it("validates a compliant catalog variant", () => {
      expect(() => validateCatalogVariant(variantPlain)).not.toThrow();
    });

    it("rejects variant with invalid fields or pricing", () => {
      expect(() =>
        validateCatalogVariant({ ...variantPlain, id: "" }),
      ).toThrow("non-empty string id");

      expect(() =>
        validateCatalogVariant({ ...variantPlain, catalogItemId: "" }),
      ).toThrow("non-empty string catalogItemId");

      expect(() =>
        validateCatalogVariant({ ...variantPlain, unitPriceKobo: -100 }),
      ).toThrow("non-negative safe integer");

      expect(() =>
        validateCatalogVariant({ ...variantPlain, unitPriceKobo: 100.5 }),
      ).toThrow("non-negative safe integer");

      expect(() =>
        validateCatalogVariant({ ...variantPlain, sku: "   " }),
      ).toThrow("Variant sku must be a non-empty string when provided.");
    });

    it("validates compliant products and services", () => {
      expect(() => validateCatalogItem(sampleProductItem)).not.toThrow();
      expect(() => validateCatalogItem(sampleServiceItem)).not.toThrow();
    });

    it("rejects item without variants that lacks a unitPriceKobo", () => {
      const itemNoPrice: CatalogItem = {
        id: "item-1",
        businessId,
        name: "Item",
        type: "product",
        hasVariants: false,
        allowFractionalQuantity: false,
        status: "active",
      };

      expect(() => validateCatalogItem(itemNoPrice)).toThrow(
        "Catalog items without variants require a valid unitPriceKobo",
      );
    });

    it("prohibits items configured with variants from defining an item-level unitPriceKobo", () => {
      const prohibitedBasePriceItem: CatalogItem = {
        ...sampleItemWithVariants,
        hasVariants: true,
        unitPriceKobo: 30_000,
      };

      expect(() => validateCatalogItem(prohibitedBasePriceItem)).toThrow(
        "Catalog items configured with variants must not define an item-level unitPriceKobo.",
      );
    });

    it("ensures invalid item-level prices are rejected for items without variants", () => {
      expect(() =>
        validateCatalogItem({ ...sampleProductItem, unitPriceKobo: -500 }),
      ).toThrow("Catalog item unit price must be a non-negative safe integer in kobo.");

      expect(() =>
        validateCatalogItem({ ...sampleProductItem, unitPriceKobo: 100.25 }),
      ).toThrow("Catalog item unit price must be a non-negative safe integer in kobo.");
    });

    it("rejects empty or whitespace-only categoryId on items when provided", () => {
      expect(() =>
        validateCatalogItem({ ...sampleProductItem, categoryId: "   " }),
      ).toThrow("Catalog item categoryId must be a non-empty string when provided.");

      expect(() =>
        validateCatalogItem({ ...sampleProductItem, categoryId: "" }),
      ).toThrow("Catalog item categoryId must be a non-empty string when provided.");
    });
  });

  describe("Business Ownership & Consistency", () => {
    it("confirms consistency when businessIds match", () => {
      expect(() =>
        validateBusinessConsistency(
          sampleItemWithVariants,
          sampleCategory,
          variantPlain,
        ),
      ).not.toThrow();
    });

    it("rejects category belonging to a different business", () => {
      const alienCategory: Category = {
        ...sampleCategory,
        businessId: "different-biz",
      };

      expect(() =>
        validateBusinessConsistency(sampleProductItem, alienCategory),
      ).toThrow("Category businessId does not match");
    });

    it("rejects variant belonging to a different business", () => {
      const alienVariant: CatalogVariant = {
        ...variantPlain,
        businessId: "different-biz",
      };

      expect(() =>
        validateBusinessConsistency(sampleItemWithVariants, undefined, alienVariant),
      ).toThrow("Variant businessId does not match");
    });

    it("rejects variant belonging to a different catalog item", () => {
      const wrongItemVariant: CatalogVariant = {
        ...variantPlain,
        catalogItemId: "different-item-id",
      };

      expect(() =>
        validateBusinessConsistency(sampleItemWithVariants, undefined, wrongItemVariant),
      ).toThrow("Variant catalogItemId does not match");
    });

    it("rejects supplying a category when item has no categoryId", () => {
      const itemWithoutCategory: CatalogItem = {
        ...sampleServiceItem,
        categoryId: undefined,
      };

      expect(() =>
        validateBusinessConsistency(itemWithoutCategory, sampleCategory),
      ).toThrow("Item categoryId does not match the provided category.");
    });

    it("rejects supplying a category whose id does not match item.categoryId", () => {
      const mismatchedCategory: Category = {
        id: "cat-different",
        businessId,
        name: "Different Category",
        status: "active",
      };

      expect(() =>
        validateBusinessConsistency(sampleProductItem, mismatchedCategory),
      ).toThrow("Item categoryId does not match the provided category.");
    });
  });

  describe("Pricing Resolution & Authoritative Variant Usage", () => {
    it("resolves unit price directly for items without variants", () => {
      const price = resolveItemUnitPrice(sampleProductItem);
      expect(price).toBe(350_000); // ₦3,500
    });

    it("resolves variant unit price using authoritative availableVariants collection", () => {
      const availableVariants = [variantPlain, variantGlossy];

      const plainPrice = resolveItemUnitPrice(
        sampleItemWithVariants,
        variantPlain,
        availableVariants,
      );
      expect(plainPrice).toBe(30_000); // ₦300

      const glossyPrice = resolveItemUnitPrice(
        sampleItemWithVariants,
        "var-glossy", // Resolves via variantId string
        availableVariants,
      );
      expect(glossyPrice).toBe(75_000); // ₦750
    });

    it("uses authoritative variant price even if caller passes tampered variant price", () => {
      const availableVariants = [variantPlain]; // Authoritative price is 30,000 kobo (₦300)

      // Caller passes a tampered variant object attempting to buy for ₦1 (100 kobo)
      const tamperedVariant: CatalogVariant = {
        ...variantPlain,
        unitPriceKobo: 100,
      };

      const resolvedPrice = resolveItemUnitPrice(
        sampleItemWithVariants,
        tamperedVariant,
        availableVariants,
      );

      // Must resolve from authoritative availableVariants, NOT the tampered object!
      expect(resolvedPrice).toBe(30_000);
    });

    it("rejects missing variant selection when item hasVariants is true", () => {
      const availableVariants = [variantPlain, variantGlossy];

      expect(() =>
        resolveItemUnitPrice(sampleItemWithVariants, undefined, availableVariants),
      ).toThrow("Variant selection is required for items with variants.");
    });

    it("rejects omitting availableVariants collection for items configured with variants", () => {
      expect(() =>
        resolveItemUnitPrice(sampleItemWithVariants, variantPlain, undefined),
      ).toThrow("Available variants collection is required for items configured with variants.");

      expect(() =>
        resolveItemUnitPrice(sampleItemWithVariants, variantPlain, []),
      ).toThrow("Available variants collection is required for items configured with variants.");
    });

    it("rejects selecting a variant for items configured without variants", () => {
      expect(() =>
        resolveItemUnitPrice(sampleProductItem, variantPlain),
      ).toThrow("Variants cannot be selected for items configured without variants.");

      expect(() =>
        resolveItemUnitPrice(sampleProductItem, undefined, [variantPlain]),
      ).toThrow("Available variants collection cannot be provided for items configured without variants.");

      expect(() =>
        resolveItemUnitPrice(sampleProductItem, undefined, []),
      ).toThrow("Available variants collection cannot be provided for items configured without variants.");
    });

    it("rejects variants that do not belong to the availableVariants collection", () => {
      const availableVariants = [variantPlain]; // Only variantPlain is available

      // variantGlossy has matching catalogItemId and businessId, but is not in availableVariants
      expect(() =>
        resolveItemUnitPrice(sampleItemWithVariants, variantGlossy, availableVariants),
      ).toThrow("Selected variant does not belong to the available variants for this item.");
    });

    it("rejects disabled or archived variants from authoritative collection", () => {
      const disabledVariant: CatalogVariant = {
        ...variantPlain,
        status: "disabled",
      };

      expect(() =>
        resolveItemUnitPrice(sampleItemWithVariants, disabledVariant, [disabledVariant]),
      ).toThrow("Cannot sell variant with status 'disabled'.");

      const archivedVariant: CatalogVariant = {
        ...variantPlain,
        status: "archived",
      };

      expect(() =>
        resolveItemUnitPrice(sampleItemWithVariants, archivedVariant, [archivedVariant]),
      ).toThrow("Cannot sell variant with status 'archived'.");
    });
  });

  describe("Lifecycle & Saleability Checks (canItemBeSold)", () => {
    it("allows active items and active variants to be sold", () => {
      expect(canItemBeSold(sampleProductItem)).toBe(true);
      expect(canItemBeSold(sampleItemWithVariants, variantPlain)).toBe(true);
    });

    it("disallows disabled or archived items from being sold", () => {
      const disabledItem: CatalogItem = {
        ...sampleProductItem,
        status: "disabled",
      };
      expect(canItemBeSold(disabledItem)).toBe(false);

      const archivedItem: CatalogItem = {
        ...sampleProductItem,
        status: "archived",
      };
      expect(canItemBeSold(archivedItem)).toBe(false);
    });

    it("disallows active items from being sold if the selected variant is disabled or archived", () => {
      const disabledVariant: CatalogVariant = {
        ...variantPlain,
        status: "disabled",
      };
      expect(canItemBeSold(sampleItemWithVariants, disabledVariant)).toBe(false);

      const archivedVariant: CatalogVariant = {
        ...variantPlain,
        status: "archived",
      };
      expect(canItemBeSold(sampleItemWithVariants, archivedVariant)).toBe(false);
    });

    it("ensures category archival does NOT prevent otherwise active items from being sold", () => {
      const archivedCategory: Category = {
        ...sampleCategory,
        status: "archived",
      };

      // Item and variant are active; category archival alone does not disable item
      expect(archivedCategory.status).toBe("archived");
      expect(canItemBeSold(sampleProductItem)).toBe(true);
      expect(canItemBeSold(sampleItemWithVariants, variantPlain)).toBe(true);
    });
  });

  describe("Quantity Policies & createSaleLineSnapshot", () => {
    it("enforces whole-number quantity policy for items where allowFractionalQuantity is false", () => {
      const snapshot = createSaleLineSnapshot({
        item: sampleProductItem,
        category: sampleCategory,
        quantityInput: "10",
      });

      expect(snapshot.quantityUnits).toBe(10 * QUANTITY_SCALE);
      expect(snapshot.subtotalKobo).toBe(3_500_000); // 10 x ₦3,500 = ₦35,000

      // Fractional numbers rejected
      expect(() =>
        createSaleLineSnapshot({
          item: sampleProductItem,
          category: sampleCategory,
          quantityInput: "2.5",
        }),
      ).toThrow("requires a whole-number quantity");
    });

    it("permits fractional quantities up to 4 decimal places for items where allowFractionalQuantity is true", () => {
      const snapshot = createSaleLineSnapshot({
        item: sampleServiceItem,
        quantityInput: "2.7500", // 2 hours 45 mins
      });

      expect(snapshot.quantityUnits).toBe(27_500);
      // 2.75 x ₦10,000 (1,000,000 kobo) = 2,750,000 kobo (₦27,500)
      expect(snapshot.subtotalKobo).toBe(2_750_000);
    });

    it("creates an immutable snapshot with readonly properties that cannot be mutated", () => {
      const snapshot = createSaleLineSnapshot({
        item: sampleItemWithVariants,
        quantityInput: "100",
        variant: variantPlain,
        category: sampleCategory,
        availableVariants: [variantPlain, variantGlossy],
      });

      expect(snapshot.businessId).toBe(businessId);
      expect(snapshot.catalogItemId).toBe("item-color-print");
      expect(snapshot.catalogItemName).toBe("Color Printing");
      expect(snapshot.variantId).toBe("var-plain");
      expect(snapshot.variantName).toBe("A4 - Plain Paper");
      expect(snapshot.businessId).toBe(businessId);
      expect(snapshot.categoryId).toBe("cat-printing");
      expect(snapshot.categoryName).toBe("Printing Services");
      expect(snapshot.unitPriceKobo).toBe(30_000);
      expect(snapshot.quantityUnits).toBe(100 * QUANTITY_SCALE);
      expect(snapshot.subtotalKobo).toBe(3_000_000); // 100 x ₦300 = ₦30,000

      // Verify runtime immutability (frozen)
      expect(Object.isFrozen(snapshot)).toBe(true);
      expect(() => {
        (snapshot as unknown as Record<string, unknown>).unitPriceKobo = 40_000;
      }).toThrow();
    });

    it("guarantees both categoryId and categoryName when item has a categoryId", () => {
      const snapshot = createSaleLineSnapshot({
        item: sampleProductItem,
        category: sampleCategory,
        quantityInput: "1",
      });

      expect(snapshot.businessId).toBe(businessId);
      expect(snapshot.categoryId).toBe("cat-printing");
      expect(snapshot.categoryName).toBe("Printing Services");
    });

    it("rejects snapshot creation when item has categoryId but category record is omitted", () => {
      expect(() =>
        createSaleLineSnapshot({
          item: sampleProductItem, // defines categoryId: "cat-printing"
          quantityInput: "1",
          // category is omitted!
        }),
      ).toThrow("Category record is required when catalog item defines a categoryId.");
    });

    it("rejects snapshot creation if an unrelated category is supplied", () => {
      const unrelatedCategory: Category = {
        id: "cat-unrelated",
        businessId,
        name: "Unrelated Category",
        status: "active",
      };

      expect(() =>
        createSaleLineSnapshot({
          item: sampleProductItem, // categoryId is cat-printing
          quantityInput: "1",
          category: unrelatedCategory,
        }),
      ).toThrow("Item categoryId does not match the provided category.");
    });

    it("rejects providing a category when item has no categoryId", () => {
      expect(() =>
        createSaleLineSnapshot({
          item: sampleServiceItem, // categoryId is undefined
          quantityInput: "1",
          category: sampleCategory,
        }),
      ).toThrow("Category cannot be provided for an item without a categoryId.");
    });

    it("rejects supplying availableVariants (including empty array) or selecting a variant for items without variants", () => {
      expect(() =>
        createSaleLineSnapshot({
          item: sampleProductItem,
          category: sampleCategory,
          quantityInput: "1",
          variant: variantPlain,
        }),
      ).toThrow("Variants cannot be selected for items configured without variants.");

      expect(() =>
        createSaleLineSnapshot({
          item: sampleProductItem,
          category: sampleCategory,
          quantityInput: "1",
          availableVariants: [variantPlain],
        }),
      ).toThrow("Available variants collection cannot be provided for items configured without variants.");

      expect(() =>
        createSaleLineSnapshot({
          item: sampleProductItem,
          category: sampleCategory,
          quantityInput: "1",
          availableVariants: [],
        }),
      ).toThrow("Available variants collection cannot be provided for items configured without variants.");
    });

    it("uses authoritative variant record for snapshot even if caller passes tampered name/price/status", () => {
      const availableVariants = [variantPlain];

      const tamperedVariant: CatalogVariant = {
        ...variantPlain,
        name: "Tampered Hack Name",
        unitPriceKobo: 50,
      };

      const snapshot = createSaleLineSnapshot({
        item: sampleItemWithVariants,
        quantityInput: "10",
        variant: tamperedVariant,
        category: sampleCategory,
        availableVariants,
      });

      // Must use authoritative name and price!
      expect(snapshot.variantName).toBe("A4 - Plain Paper");
      expect(snapshot.unitPriceKobo).toBe(30_000);
      expect(snapshot.subtotalKobo).toBe(300_000); // 10 x ₦300 = ₦3,000 (NOT 10 x ₦0.50!)
    });

    it("rejects snapshot creation if caller attempts to pass active variant when authoritative is disabled", () => {
      const authoritativeDisabled: CatalogVariant = {
        ...variantPlain,
        status: "disabled",
      };

      const spoofedActiveVariant: CatalogVariant = {
        ...variantPlain,
        status: "active",
      };

      expect(() =>
        createSaleLineSnapshot({
          item: sampleItemWithVariants,
          quantityInput: "1",
          variant: spoofedActiveVariant,
          category: sampleCategory,
          availableVariants: [authoritativeDisabled],
        }),
      ).toThrow("Cannot sell a disabled variant.");
    });

    it("rejects snapshot creation for disabled or archived items", () => {
      const disabledItem: CatalogItem = {
        ...sampleProductItem,
        status: "disabled",
      };

      expect(() =>
        createSaleLineSnapshot({
          item: disabledItem,
          category: sampleCategory,
          quantityInput: "1",
        }),
      ).toThrow("Cannot sell a disabled catalogue item.");

      const archivedItem: CatalogItem = {
        ...sampleProductItem,
        status: "archived",
      };

      expect(() =>
        createSaleLineSnapshot({
          item: archivedItem,
          category: sampleCategory,
          quantityInput: "1",
        }),
      ).toThrow("Cannot sell an archived catalogue item.");
    });

    it("rejects snapshot creation if selected variant is not in availableVariants", () => {
      expect(() =>
        createSaleLineSnapshot({
          item: sampleItemWithVariants,
          quantityInput: "1",
          variant: variantGlossy,
          category: sampleCategory,
          availableVariants: [variantPlain], // Only variantPlain is available
        }),
      ).toThrow("Selected variant does not belong to the available variants for this item.");
    });
  });

  describe("Integration with Discount Engine", () => {
    it("converts snapshot to SaleLineContext and seamlessly feeds discount evaluation and authorization", () => {
      // 1. Create a sale line snapshot: 100 copies of Color Printing (A4 Plain) = ₦30,000 (3,000,000 kobo)
      const snapshot: SaleLineSnapshot = createSaleLineSnapshot({
        item: sampleItemWithVariants,
        quantityInput: "100",
        variant: variantPlain,
        category: sampleCategory,
        availableVariants: [variantPlain, variantGlossy],
      });

      // 2. Convert to context for discount engine
      const context = snapshotToSaleLineContext(snapshot);
      expect(context.catalogItemId).toBe("item-color-print");
      expect(context.variantId).toBe("var-plain");
      expect(context.categoryId).toBe("cat-printing");
      expect(context.quantityUnits).toBe(100 * QUANTITY_SCALE);
      expect(context.subtotalKobo).toBe(3_000_000);

      // 3. Define configured discount rules
      const variantDiscountRule: DiscountRule = {
        id: "rule-var-plain",
        name: "100+ Plain Printing 15% Off",
        enabled: true,
        scope: { type: "variant", variantId: "var-plain" },
        discount: { type: "percentage", basisPoints: 1_500 }, // 15%
        minQuantityUnits: 100 * QUANTITY_SCALE,
      };

      const businessRule: DiscountRule = {
        id: "rule-biz",
        name: "Storewide 5% Off",
        enabled: true,
        scope: { type: "business" },
        discount: { type: "percentage", basisPoints: 500 },
      };

      // 4. Evaluate in Option C discount selector
      const evaluations = evaluateDiscountRulesForLineItem(
        [variantDiscountRule, businessRule],
        context,
      );

      expect(evaluations).toHaveLength(2);
      expect(evaluations[0].isBestMatch).toBe(true);
      expect(evaluations[0].rule.id).toBe("rule-var-plain");
      expect(evaluations[0].potentialDiscountKobo).toBe(450_000); // 15% of ₦30,000 = ₦4,500

      // 5. Authorize discount selection
      const permissions: DiscountPermissions = {
        canApplyConfiguredDiscounts: true,
        canApplyNonMatchingRules: false,
        canApplyManualDiscounts: true,
      };

      const authorizedDiscountKobo = authorizeRuleSelection(
        variantDiscountRule,
        context,
        permissions,
      );

      expect(authorizedDiscountKobo).toBe(450_000);
    });
  });
});
