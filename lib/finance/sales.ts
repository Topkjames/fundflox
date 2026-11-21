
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
