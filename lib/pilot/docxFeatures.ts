import { formatNaira } from "../finance/money";
import type { LedgerSummaryInput } from "./ledger";
import type { DailySplit } from "./targets";

export interface FundSummary {
  receivedKobo: number;
  targetsTotalKobo: number;
  leftAfterTargetsKobo: number;
  extraAboveTargetKobo: number;
  baseUnallocatedKobo: number;
  targetsPercent: number;
  leftPercent: number;
  extraPercent: number;
  baseUnallocatedPercent: number;
}

export function calculateFundSummary(
  split: DailySplit,
  receivedKobo: number,
  dailyExpectedKobo: number,
): FundSummary {
  const targetsTotalKobo = split.funded.reduce((sum, item) => sum + item.amountKobo, 0);
  const leftAfterTargetsKobo = split.leftKobo;
  const extraAboveTargetKobo =
    dailyExpectedKobo > 0 && receivedKobo > dailyExpectedKobo
      ? Math.min(leftAfterTargetsKobo, receivedKobo - dailyExpectedKobo)
      : 0;
  const baseUnallocatedKobo = Math.max(0, leftAfterTargetsKobo - extraAboveTargetKobo);

  const pct = (part: number) =>
    receivedKobo > 0 ? Number(((part / receivedKobo) * 100).toFixed(2)) : 0;

  return {
    receivedKobo,
    targetsTotalKobo,
    leftAfterTargetsKobo,
    extraAboveTargetKobo,
    baseUnallocatedKobo,
    targetsPercent: pct(targetsTotalKobo),
    leftPercent: pct(leftAfterTargetsKobo),
    extraPercent: pct(extraAboveTargetKobo),
    baseUnallocatedPercent: pct(baseUnallocatedKobo),
  };
}

export interface SundayBreakAllocation {
  sundayShareKobo: number;
  allocatedToSundayKobo: number;
  remainingForSundayKobo: number;
  leftAfterSundayKobo: number;
}

/**
 * Working-day order from the draft:
 * 1) Today's targets (already deducted in split)
 * 2) Queued targets (when includeQueues is enabled)
 * 3) Extra toward that week's Sunday / break-day share until full.
 */
export function allocateSundayBreakReserve(
  leftAfterTargetsKobo: number,
  sundayShareKobo: number,
): SundayBreakAllocation {
  if (sundayShareKobo <= 0 || leftAfterTargetsKobo <= 0) {
    return {
      sundayShareKobo,
      allocatedToSundayKobo: 0,
      remainingForSundayKobo: Math.max(0, sundayShareKobo),
      leftAfterSundayKobo: Math.max(0, leftAfterTargetsKobo),
    };
  }
  const allocated = Math.min(leftAfterTargetsKobo, sundayShareKobo);
  return {
    sundayShareKobo,
    allocatedToSundayKobo: allocated,
    remainingForSundayKobo: sundayShareKobo - allocated,
    leftAfterSundayKobo: leftAfterTargetsKobo - allocated,
  };
}

export interface DailyTargetEntry {
  date: string; // YYYY-MM-DD
  amountKobo: number;
}

export interface WeekGroup {
  weekNumber: number;
  entries: DailyTargetEntry[];
  totalKobo: number;
}

export interface MonthGroup {
  monthKey: string; // YYYY-MM
  monthLabel: string;
  weeks: WeekGroup[];
  totalKobo: number;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function groupEntriesByMonthAndWeek(entries: readonly DailyTargetEntry[]): MonthGroup[] {
  const byMonth = new Map<string, DailyTargetEntry[]>();
  for (const entry of entries) {
    const monthKey = entry.date.slice(0, 7);
    const list = byMonth.get(monthKey) ?? [];
    list.push(entry);
    byMonth.set(monthKey, list);
  }

  const months: MonthGroup[] = [];
  const sortedMonthKeys = [...byMonth.keys()].sort((a, b) => b.localeCompare(a));

  for (const monthKey of sortedMonthKeys) {
    const monthEntries = [...(byMonth.get(monthKey) ?? [])].sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    const [, monthPart] = monthKey.split("-");
    const monthIdx = Math.max(0, Math.min(11, Number(monthPart) - 1));
    const monthLabel = MONTH_NAMES[monthIdx] ?? monthKey;

    const weeks: WeekGroup[] = [];
    for (let i = 0; i < monthEntries.length; i += 7) {
      const slice = monthEntries.slice(i, i + 7);
      weeks.push({
        weekNumber: weeks.length + 1,
        entries: slice,
        totalKobo: slice.reduce((sum, e) => sum + e.amountKobo, 0),
      });
    }

    months.push({
      monthKey,
      monthLabel,
      weeks,
      totalKobo: monthEntries.reduce((sum, e) => sum + e.amountKobo, 0),
    });
  }

  return months;
}

export function daysBetweenIsoDates(fromDate: string, toDate: string): number {
  const fromMs = Date.parse(`${fromDate}T00:00:00Z`);
  const toMs = Date.parse(`${toDate}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.floor((toMs - fromMs) / (24 * 60 * 60 * 1000));
}

/**
 * After 3 days an unpaid credit is marked "Overdue".
 */
export function isCreditOverdue(
  saleDate: string,
  referenceDate: string,
  outstandingKobo: number,
): boolean {
  if (outstandingKobo <= 0) return false;
  return daysBetweenIsoDates(saleDate, referenceDate) >= 3;
}

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Compares today's sales with yesterday (or last Monday if today is Monday),
 * and reports cash received, credit balance, and 3-day credit reminder.
 */
export function buildDayComparisonReply(
  ledger: LedgerSummaryInput,
  selectedDate: string,
): string {
  const d = new Date(`${selectedDate}T00:00:00Z`);
  const isMonday = !Number.isNaN(d.getTime()) && d.getUTCDay() === 1;
  const compareDate = shiftIsoDate(selectedDate, isMonday ? -7 : -1);
  const compareLabel = isMonday ? "last Monday" : "yesterday";

  const salesOnDate = (date: string) =>
    ledger.sales
      .filter((s) => s.date === date)
      .reduce((sum, s) => sum + s.totalKobo, 0);

  const cashOnDate = (date: string) =>
    ledger.sales
      .flatMap((s) => s.payments)
      .filter((p) => p.date === date)
      .reduce((sum, p) => sum + p.amountKobo, 0);

  const todaySales = salesOnDate(selectedDate);
  const todayCash = cashOnDate(selectedDate);
  const todayCredit = Math.max(0, todaySales - todayCash);
  const prevSales = salesOnDate(compareDate);

  let comparisonText = `No recorded sales on ${compareLabel} (${compareDate}) to compare against.`;
  if (prevSales > 0) {
    const diffPercent = Math.round(((todaySales - prevSales) / prevSales) * 100);
    comparisonText =
      diffPercent >= 0
        ? `This is ${diffPercent}% higher than ${compareLabel}'s sales.`
        : `This is ${Math.abs(diffPercent)}% lower than ${compareLabel}'s sales.`;
  }

  return `We made ${formatNaira(todaySales)} and received ${formatNaira(todayCash)} cash${
    todayCredit > 0 ? ` with credit sales of ${formatNaira(todayCredit)}` : ""
  }. ${comparisonText}${todayCredit > 0 ? " Remember to clear credit within 3 days." : ""}`;
}
