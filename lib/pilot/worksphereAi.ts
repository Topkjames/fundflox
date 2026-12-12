import { formatNaira } from "../finance/money";
import { calculateLedgerSummary, LedgerPeriod, LedgerSummaryInput } from "./ledger";
import { answerWorkSphere } from "./worksphere";

export interface WorkSphereAiInput {
  question: string;
  period: LedgerPeriod;
  selectedDate: string;
  aggregates: {
    selectedPeriod: {
      sales: string;
      received: string;
      expenses: string;
      receivables: string;
      unpaidExpenses: string;
      setAsides: string;
      goalProgress: {
        sales: string;
        goal: string;
        operatingDay: boolean;
      };
      saleCount: number;
      topExpenseCategories: readonly {
        category: string;
        amount: string;
        percent: number | null;
      }[];
    };
    selectedDay: {
      sales: string;
      received: string;
      expenses: string;
      receivables: string;
      unpaidExpenses: string;
      setAsides: string;
      goalProgress: {
        sales: string;
        goal: string;
        operatingDay: boolean;
      };
      saleCount: number;
    };
    weekSalesByDay: readonly {
      day: string;
      sales: string;
    }[];
  };
}

export type WorkSphereGeminiGenerator = (
  input: WorkSphereAiInput,
  signal: AbortSignal,
) => Promise<string>;

export type WorkSphereAiAnswer =
  | { answer: string; source: "gemini" }
  | { answer: string; source: "basic" };

export const GEMINI_TIMEOUT_MS = 8_000;
const MAX_ANSWER_LENGTH = 1_200;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function buildWorkSphereAiInput(
  question: string,
  ledger: LedgerSummaryInput,
  period: LedgerPeriod,
  selectedDate: string,
): WorkSphereAiInput {
  const selectedSummary = calculateLedgerSummary(ledger, period, selectedDate);
  const daySummary = calculateLedgerSummary(ledger, "day", selectedDate);

  return {
    question,
    period,
    selectedDate,
    aggregates: {
      selectedPeriod: {
        sales: formatNaira(selectedSummary.salesKobo),
        received: formatNaira(selectedSummary.receivedKobo),
        expenses: formatNaira(selectedSummary.expensesKobo),
        receivables: formatNaira(selectedSummary.receivablesKobo),
        unpaidExpenses: formatNaira(selectedSummary.unpaidExpensesKobo),
        setAsides: formatNaira(selectedSummary.allocationsKobo),
        goalProgress: {
          sales: formatNaira(selectedSummary.salesKobo),
          goal: formatNaira(selectedSummary.goalKobo),
          operatingDay: selectedSummary.isOperatingDay,
        },
        saleCount: selectedSummary.saleCount,
        topExpenseCategories: selectedSummary.expenseShares.slice(0, 3).map((share) => ({
          category: share.category,
          amount: formatNaira(share.amountKobo),
          percent: share.percent,
        })),
      },
      selectedDay: {
        sales: formatNaira(daySummary.salesKobo),
        received: formatNaira(daySummary.receivedKobo),
        expenses: formatNaira(daySummary.expensesKobo),
        receivables: formatNaira(daySummary.receivablesKobo),
        unpaidExpenses: formatNaira(daySummary.unpaidExpensesKobo),
        setAsides: formatNaira(daySummary.allocationsKobo),
        goalProgress: {
          sales: formatNaira(daySummary.salesKobo),
          goal: formatNaira(daySummary.goalKobo),
          operatingDay: daySummary.isOperatingDay,
        },
        saleCount: daySummary.saleCount,
      },
      weekSalesByDay: getWeekDates(selectedDate).map((date) => {
        const summary = calculateLedgerSummary(ledger, "day", date);
        const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
        return { day: WEEKDAYS[weekday], sales: formatNaira(summary.salesKobo) };
      }),
    },
  };
}

export async function answerWithWorkSphereAi(
  question: string,
  ledger: LedgerSummaryInput,
  period: LedgerPeriod,
  selectedDate: string,
  generate: WorkSphereGeminiGenerator | null,
): Promise<WorkSphereAiAnswer> {
  const basicAnswer = answerWorkSphere(question, ledger, period, selectedDate);
  if (!generate) return { answer: basicAnswer, source: "basic" };

  const input = buildWorkSphereAiInput(question, ledger, period, selectedDate);
  try {
    const answer = (await generate(input, AbortSignal.timeout(GEMINI_TIMEOUT_MS))).trim();
    if (
      !answer ||
      answer.length > MAX_ANSWER_LENGTH ||
      !containsOnlySuppliedNumbers(answer, input.aggregates)
    ) {
      return { answer: basicAnswer, source: "basic" };
    }
    return { answer, source: "gemini" };
  } catch {
    return { answer: basicAnswer, source: "basic" };
  }
}

export function containsOnlySuppliedNumbers(
  answer: string,
  aggregates: WorkSphereAiInput["aggregates"],
): boolean {
  const allowedAmounts = new Set(collectNairaAmounts(aggregates));
  const currencyPattern = /₦\s*([\d,]+(?:\.\d{1,2})?)/g;
  const currencyMatches = [...answer.matchAll(currencyPattern)];

  if (answer.includes("₦") && currencyMatches.length === 0) return false;
  if (/₦\s*[\d,.]+\s*(?:k|m|thousand|million)\b/i.test(answer)) return false;
  if (/-\s*₦\s*\d/.test(answer)) return false;

  for (const match of currencyMatches) {
    const amount = nairaTextToKobo(match[1]);
    if (amount === null || !allowedAmounts.has(amount)) return false;
  }

  const remainder = answer.replace(currencyPattern, " ");
  if (
    /\b(?:NGN|naira)\s*\d|\d[\d,]*(?:\.\d+)?\s*(?:NGN|naira)\b/i.test(remainder)
  ) {
    return false;
  }

  const allowedPlainNumbers = collectAllowedPlainNumbers(aggregates);
  const numberPattern = /\b\d+(?:,\d{3})*(?:\.\d+)?%?\b/g;
  for (const match of remainder.matchAll(numberPattern)) {
    const token = match[0];
    const value = Number(token.replace(/[% ,]/g, ""));
    if (!Number.isFinite(value) || !allowedPlainNumbers.has(value)) return false;
  }

  return true;
}

function getWeekDates(selectedDate: string): string[] {
  const date = new Date(`${selectedDate}T00:00:00.000Z`);
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - mondayOffset);

  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(date);
    day.setUTCDate(day.getUTCDate() + index);
    return day.toISOString().slice(0, 10);
  });
}

function collectNairaAmounts(value: unknown): number[] {
  if (typeof value === "string") {
    const matches = [...value.matchAll(/₦\s*([\d,]+(?:\.\d{1,2})?)/g)];
    return matches.flatMap((match) => {
      const amount = nairaTextToKobo(match[1]);
      return amount === null ? [] : [amount];
    });
  }
  if (Array.isArray(value)) return value.flatMap(collectNairaAmounts);
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(collectNairaAmounts);
  }
  return [];
}

function collectAllowedPlainNumbers(value: unknown, key = ""): Set<number> {
  if (typeof value === "number") {
    return key === "saleCount" || key === "percent" ? new Set([value]) : new Set();
  }
  if (Array.isArray(value)) {
    return value.reduce<Set<number>>((numbers, item) => {
      for (const number of collectAllowedPlainNumbers(item, key)) numbers.add(number);
      return numbers;
    }, new Set());
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).reduce<Set<number>>((numbers, [childKey, childValue]) => {
      for (const number of collectAllowedPlainNumbers(childValue, childKey)) numbers.add(number);
      return numbers;
    }, new Set());
  }
  return new Set();
}

function nairaTextToKobo(value: string): number | null {
  const [whole, fraction = ""] = value.replace(/,/g, "").split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(amount) ? amount : null;
}
