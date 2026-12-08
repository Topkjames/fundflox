
/**
 * FundFlox Money Utilities
 *
 * All monetary calculations use integer kobo.
 * 100 kobo = 1 naira.
 */

export type Kobo = number;

const KOBO_PER_NAIRA = 100;

/**
 * Converts a naira amount into integer kobo.
 * Accepts decimal strings to avoid floating-point input errors.
 */
export function nairaToKobo(amount: string): Kobo {
  const normalized = amount.trim();

  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    throw new Error("Invalid naira amount. Use up to two decimal places.");
  }

  const [naira, kobo = ""] = normalized.split(".");

  const result =
    BigInt(naira) * BigInt(KOBO_PER_NAIRA) +
    BigInt(kobo.padEnd(2, "0"));

  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Amount exceeds the safe monetary limit.");
  }

  return Number(result);
}

/**
 * Adds two monetary amounts safely.
 */
export function addKobo(a: Kobo, b: Kobo): Kobo {
  assertValidKobo(a);
  assertValidKobo(b);

  const result = a + b;

  if (!Number.isSafeInteger(result)) {
    throw new Error("Monetary result exceeds the safe integer limit.");
  }

  return result;
}

/**
 * Subtracts one monetary amount from another.
 */
export function subtractKobo(a: Kobo, b: Kobo): Kobo {
  assertValidKobo(a);
  assertValidKobo(b);

  const result = a - b;

  if (!Number.isSafeInteger(result)) {
    throw new Error("Monetary result exceeds the safe integer limit.");
  }

  return result;
}

/**
 * Formats integer kobo as Nigerian naira.
 */
export function formatNaira(amount: Kobo): string {
  assertValidKobo(amount);

  const wholeNaira = Math.trunc(amount / KOBO_PER_NAIRA);
  const remainingKobo = amount % KOBO_PER_NAIRA;
  const formattedWholeNaira = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(wholeNaira);

  return `${formattedWholeNaira}.${String(remainingKobo).padStart(2, "0")}`;
}

/**
 * Validates a monetary amount represented in kobo.
 */
function assertValidKobo(amount: Kobo): void {
  if (!Number.isSafeInteger(amount)) {
    throw new Error("Monetary amounts must be safe integers in kobo.");
  }
}
