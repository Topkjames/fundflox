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
    comparisonDay: { label: string; sales: string };
    selectedDay: {
      goalRemaining: string;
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

export const GEMINI_TIMEOUT_MS = 12_000;
const MAX_ANSWER_LENGTH = 4_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function buildWorkSphereAiInput(
  question: string,
  ledger: LedgerSummaryInput,
  period: LedgerPeriod,
  selectedDate: string,
): WorkSphereAiInput {
  const selectedSummary = calculateLedgerSummary(ledger, period, selectedDate);
  const daySummary = calculateLedgerSummary(ledger, "day", selectedDate);
  // Compare with yesterday, or with last Monday when the selected day is a Monday.
  const compareDate = new Date(`${selectedDate}T00:00:00.000Z`);
  const isMonday = compareDate.getUTCDay() === 1;
  compareDate.setUTCDate(compareDate.getUTCDate() - (isMonday ? 7 : 1));
  const compareSummary = calculateLedgerSummary(ledger, "day", compareDate.toISOString().slice(0, 10));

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
      comparisonDay: {
        label: isMonday ? "last Monday" : "yesterday",
        sales: formatNaira(compareSummary.salesKobo),
      },
      selectedDay: {
        goalRemaining: formatNaira(Math.max(0, daySummary.goalKobo - daySummary.salesKobo)),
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
    if (!answer || answer.length > MAX_ANSWER_LENGTH || hasUnsuppliedAmount(answer, input)) {
      return { answer: basicAnswer, source: "basic" };
    }
    return { answer, source: "gemini" };
  } catch {
    return { answer: basicAnswer, source: "basic" };
  }
}

// A naira amount written as "₦1,000", "NGN 1,000" or "1,000 naira", optionally with k/m/thousand/million.
const NAIRA_AMOUNT =
  /(?:₦|\bNGN)\s*-?\s*(\d[\d,]*(?:\.\d+)?)(?:\s*(k|m|thousand|million)\b)?|(\d[\d,]*(?:\.\d+)?)(?:\s*(k|m|thousand|million))?\s*naira\b/gi;

function extractAmountsInKobo(text: string): number[] {
  return Array.from(text.matchAll(NAIRA_AMOUNT), (match) => {
    const value = Number((match[1] ?? match[3]).replace(/,/g, ""));
    const unit = (match[2] ?? match[4])?.toLowerCase();
    const multiplier = unit === "k" || unit === "thousand" ? 1_000 : unit ? 1_000_000 : 1;
    return Math.round(value * multiplier * 100);
  });
}

// Only figures calculated by the app (the aggregates) count as supplied, never the user's question.
function hasUnsuppliedAmount(answer: string, input: WorkSphereAiInput): boolean {
  const supplied = new Set(extractAmountsInKobo(JSON.stringify(input.aggregates)));
  return extractAmountsInKobo(answer).some((amount) => !supplied.has(amount));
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