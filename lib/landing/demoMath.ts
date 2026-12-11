export const DEMO_DAILY_TARGET_KOBO = 5_000_000;

export const DEMO_BILLS = [
  { id: "rent", name: "Rent", amountKobo: 143_770 },
  { id: "power", name: "Electricity and fuel", amountKobo: 666_667 },
  { id: "internet", name: "Internet and phone", amountKobo: 96_154 },
] as const;

export interface DemoBillProgress {
  id: (typeof DEMO_BILLS)[number]["id"];
  name: string;
  amountKobo: number;
  coveredKobo: number;
  remainingKobo: number;
  progressPercent: number;
  targetPercent: number;
}

export interface DemoPlan {
  totalSalesKobo: number;
  bills: readonly DemoBillProgress[];
  billsTotalKobo: number;
  remainingToCoverKobo: number;
  leftAfterBillsKobo: number;
  targetReached: boolean;
}

export function calculateDemoPlan(salesAmountsKobo: readonly number[]): DemoPlan {
  const totalSalesKobo = salesAmountsKobo.reduce((total, amount) => total + amount, 0);
  let unassignedSalesKobo = totalSalesKobo;
  const bills = DEMO_BILLS.map((bill) => {
    const coveredKobo = Math.min(unassignedSalesKobo, bill.amountKobo);
    unassignedSalesKobo -= coveredKobo;
    const remainingKobo = bill.amountKobo - coveredKobo;

    return {
      ...bill,
      coveredKobo,
      remainingKobo,
      progressPercent: Math.round((coveredKobo / bill.amountKobo) * 100),
      targetPercent: Math.round((bill.amountKobo / DEMO_DAILY_TARGET_KOBO) * 100),
    };
  });
  const billsTotalKobo = DEMO_BILLS.reduce((total, bill) => total + bill.amountKobo, 0);

  return {
    totalSalesKobo,
    bills,
    billsTotalKobo,
    remainingToCoverKobo: Math.max(0, billsTotalKobo - totalSalesKobo),
    leftAfterBillsKobo: Math.max(0, totalSalesKobo - billsTotalKobo),
    targetReached: totalSalesKobo >= DEMO_DAILY_TARGET_KOBO,
  };
}

export function wholeNaira(kobo: number): number {
  return Math.round(kobo / 100);
}
