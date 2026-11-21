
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