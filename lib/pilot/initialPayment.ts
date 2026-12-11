export type InitialPaymentChoice = "full" | "part" | "unpaid";

export function resolveInitialPayment(
  choice: unknown,
  totalKobo: number,
  partialPaymentKobo: number | null,
): number | null {
  if (choice === "full") return totalKobo;
  if (choice === "unpaid") return null;
  if (choice !== "part") {
    throw new Error("Choose whether the record was paid in full, paid part, or not paid yet.");
  }
  if (partialPaymentKobo === null || !Number.isSafeInteger(partialPaymentKobo)) {
    throw new Error("Enter how much was paid now.");
  }
  if (partialPaymentKobo <= 0) {
    throw new Error("The amount paid now must be greater than zero.");
  }
  if (partialPaymentKobo >= totalKobo) {
    throw new Error("The amount paid now must be less than the total amount.");
  }
  return partialPaymentKobo;
}
