
/**
 * FundFlox Sales Calculation Engine
 *
 * Quantities are stored as integers scaled by 10,000.
 * Example: 2.5000 units = 25,000 quantity units.
 *
 * Monetary values are stored separately in integer kobo.
 */

export type QuantityUnits = number;

export const QUANTITY_SCALE = 10_000;


/**
 * Discount calculation types.
 *
 * Percentage discounts use basis points:
 * 100 basis points = 1%
 * 500 basis points = 5%
 *
 * Fixed discounts are stored in integer kobo.
 */
export type DiscountInput =
  | {
      type: "percentage";
      basisPoints: number;
    }
  | {
      type: "fixed";
      amountKobo: number;
    };

export type DiscountType = DiscountInput["type"];

export const BASIS_POINTS_SCALE = 10_000;


/**
 * Converts a quantity string into scaled integer units.
 *
 * Fractional quantities are allowed only when the
 * product or service configuration permits them.
 */
export function parseQuantity(
  value: string,
  allowFractional: boolean,
): QuantityUnits {
  const normalized = value.trim();

  if (!/^\d+(?:\.\d{1,4})?$/.test(normalized)) {
    throw new Error(
      "Invalid quantity. Use a positive number with up to four decimal places.",
    );
  }

  const [whole, fraction = ""] = normalized.split(".");

  const quantity =
    BigInt(whole) * BigInt(QUANTITY_SCALE) +
    BigInt(fraction.padEnd(4, "0"));

  if (quantity <= 0n) {
    throw new Error("Quantity must be greater than zero.");
  }

  if (!allowFractional && quantity % BigInt(QUANTITY_SCALE) !== 0n) {
    throw new Error("This product or service requires a whole-number quantity.");
  }

  if (quantity > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Quantity exceeds the supported limit.");
  }

  return Number(quantity);
}


/**
 * Calculates the subtotal for a sales line.
 *
 * Unit price is stored in kobo per whole unit.
 * Quantity is stored as an integer scaled by 10,000.
 *
 * Results are rounded to the nearest kobo,
 * with half a kobo rounded up.
 */
export function calculateSubtotal(
  unitPriceKobo: number,
  quantityUnits: QuantityUnits,
): number {
  if (!Number.isSafeInteger(unitPriceKobo) || unitPriceKobo < 0) {
    throw new Error("Unit price must be a non-negative safe integer in kobo.");
  }

  if (!Number.isSafeInteger(quantityUnits) || quantityUnits <= 0) {
    throw new Error("Quantity must be a positive safe integer.");
  }

  const product = BigInt(unitPriceKobo) * BigInt(quantityUnits);
  const scale = BigInt(QUANTITY_SCALE);

  const quotient = product / scale;
  const remainder = product % scale;

  // Round to the nearest kobo, with half rounded up.
  const rounded = quotient + (remainder * 2n >= scale ? 1n : 0n);

  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Subtotal exceeds the safe monetary limit.");
  }

  return Number(rounded);
}

/**
 * Calculates a percentage discount in kobo.
 *
 * Uses basis points to avoid floating-point errors.
 * Rounds to the nearest kobo, with half rounded up.
 */
export function calculatePercentageDiscount(
  subtotalKobo: number,
  discountBasisPoints: number,
): number {
  if (!Number.isSafeInteger(subtotalKobo) || subtotalKobo < 0) {
    throw new Error("Subtotal must be a non-negative safe integer in kobo.");
  }

  if (
    !Number.isSafeInteger(discountBasisPoints) ||
    discountBasisPoints < 0 ||
    discountBasisPoints > BASIS_POINTS_SCALE
  ) {
    throw new Error("Discount must be between 0% and 100%.");
  }

  const product = BigInt(subtotalKobo) * BigInt(discountBasisPoints);
  const scale = BigInt(BASIS_POINTS_SCALE);

  const quotient = product / scale;
  const remainder = product % scale;

  const rounded = quotient + (remainder * 2n >= scale ? 1n : 0n);

  return Number(rounded);
}


/**
 * Calculates a fixed-amount discount in kobo.
 *
 * The discount cannot exceed the original subtotal.
 */
export function calculateFixedDiscount(
  subtotalKobo: number,
  discountAmountKobo: number,
): number {
  if (!Number.isSafeInteger(subtotalKobo) || subtotalKobo < 0) {
    throw new Error("Subtotal must be a non-negative safe integer in kobo.");
  }

  if (
    !Number.isSafeInteger(discountAmountKobo) ||
    discountAmountKobo < 0
  ) {
    throw new Error("Discount must be a non-negative safe integer in kobo.");
  }

  if (discountAmountKobo > subtotalKobo) {
    throw new Error("Discount cannot exceed the sales subtotal.");
  }

  return discountAmountKobo;
}

/**
 * Calculates a discount using either percentage or fixed-amount input.
 */
export function calculateDiscount(
  subtotalKobo: number,
  discount: DiscountInput,
): number {
  switch (discount.type) {
    case "percentage":
      return calculatePercentageDiscount(
        subtotalKobo,
        discount.basisPoints,
      );

    case "fixed":
      return calculateFixedDiscount(
        subtotalKobo,
        discount.amountKobo,
      );
  }
}

/**
 * Calculates the final sale total after applying a discount.
 *
 * Final Sale Total = Subtotal - Discount
 *
 * All amounts are in integer kobo.
 * The discount cannot exceed the subtotal.
 */
export function calculateFinalSaleTotal(
  subtotalKobo: number,
  discountKobo: number,
): number {
  if (!Number.isSafeInteger(subtotalKobo) || subtotalKobo < 0) {
    throw new Error("Subtotal must be a non-negative safe integer in kobo.");
  }

  if (!Number.isSafeInteger(discountKobo) || discountKobo < 0) {
    throw new Error("Discount amount must be a non-negative safe integer in kobo.");
  }

  if (discountKobo > subtotalKobo) {
    throw new Error("Discount cannot exceed the sales subtotal.");
  }

  const finalTotal = subtotalKobo - discountKobo;

  if (!Number.isSafeInteger(finalTotal)) {
    throw new Error("Final sale total exceeds the safe integer limit.");
  }

  return finalTotal;
}
