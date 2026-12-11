import { addKobo, Kobo } from "../finance/money";

export type LedgerPaymentMethod = "cash" | "transfer" | "pos" | "other";
export type LedgerPeriod = "day" | "month" | "year";

export interface LedgerPayment {
  readonly id: string;
  readonly date: string;
  readonly amountKobo: Kobo;
  readonly method: LedgerPaymentMethod;
}

export interface LedgerSale {
  readonly id: string;
  readonly date: string;
  readonly description: string;
  readonly category: string;
  readonly totalKobo: Kobo;
  readonly payments: readonly LedgerPayment[];
}

export interface LedgerExpense {
  readonly id: string;
  readonly date: string;
  readonly description: string;
  readonly category: string;
  readonly amountKobo: Kobo;
  readonly payments: readonly LedgerPayment[];
}

export interface LedgerAllocation {
  readonly id: string;
  readonly date: string;
  readonly purpose: string;
  readonly amountKobo: Kobo;
}

export interface LedgerData {
  readonly version: 1;
  readonly businessName: string;
  readonly dailySalesGoalKobo: Kobo;
  readonly operatingWeekdays: readonly number[];
  readonly operatingDayOverrides: Readonly<Record<string, boolean>>;
  readonly sales: readonly LedgerSale[];
  readonly expenses: readonly LedgerExpense[];
  readonly allocations: readonly LedgerAllocation[];
}

export interface LedgerSummary {
  readonly salesKobo: Kobo;
  readonly receivedKobo: Kobo;
  readonly expensesKobo: Kobo;
  readonly expensePaymentsKobo: Kobo;
  readonly allocationsKobo: Kobo;
  readonly receivablesKobo: Kobo;
  readonly unpaidExpensesKobo: Kobo;
  readonly goalKobo: Kobo;
  readonly operatingDays: number;
  readonly isOperatingDay: boolean;
  readonly saleCount: number;
  readonly expenseCount: number;
  readonly expenseShares: readonly { category: string; amountKobo: Kobo; percent: number | null }[];
}

export type LedgerSummaryInput = Pick<
  LedgerData,
  "dailySalesGoalKobo" | "operatingWeekdays" | "operatingDayOverrides" | "sales" | "expenses" | "allocations"
>;

const SAFE_KOBO_LIMIT = BigInt(Number.MAX_SAFE_INTEGER);

export const DEFAULT_OPERATING_WEEKDAYS = [1, 2, 3, 4, 5, 6] as const;

export const DEFAULT_SALE_CATEGORIES = [
  "Design",
  "Online registration",
  "Web development",
  "Printing",
  "Photocopy",
  "Training",
  "Other service",
] as const;

export const DEFAULT_EXPENSE_CATEGORIES = [
  "Rent",
  "Internet",
  "Electricity & fuel",
  "Transport",
  "Airtime",
  "Food",
  "Supplies",
  "Maintenance",
  "Other",
] as const;

export function createEmptyLedger(): LedgerData {
  return {
    version: 1,
    businessName: "",
    dailySalesGoalKobo: 5_000_000,
    operatingWeekdays: [...DEFAULT_OPERATING_WEEKDAYS],
    operatingDayOverrides: {},
    sales: [],
    expenses: [],
    allocations: [],
  };
}

export function sumPayments(payments: readonly LedgerPayment[]): Kobo {
  return payments.reduce((total, payment) => addKobo(total, payment.amountKobo), 0);
}

export function outstandingSaleKobo(sale: LedgerSale): Kobo {
  return sale.totalKobo - sumPayments(sale.payments);
}

export function calculateLedgerSummary(
  ledger: LedgerSummaryInput,
  period: LedgerPeriod,
  selectedDate: string,
): LedgerSummary {
  const { start, end } = getPeriodBounds(period, selectedDate);
  const salesInPeriod = ledger.sales.filter((sale) => isBetween(sale.date, start, end));
  const expensesInPeriod = ledger.expenses.filter((expense) => isBetween(expense.date, start, end));
  const salesKobo = sumValues(salesInPeriod.map((sale) => sale.totalKobo));
  const expensesKobo = sumValues(expensesInPeriod.map((expense) => expense.amountKobo));
  const receivedKobo = sumValues(
    ledger.sales.flatMap((sale) =>
      sale.payments
        .filter((payment) => isBetween(payment.date, start, end))
        .map((payment) => payment.amountKobo),
    ),
  );
  const expensePaymentsKobo = sumValues(
    ledger.expenses.flatMap((expense) =>
      expense.payments
        .filter((payment) => isBetween(payment.date, start, end))
        .map((payment) => payment.amountKobo),
    ),
  );
  const allocationsKobo = sumValues(
    ledger.allocations
      .filter((allocation) => isBetween(allocation.date, start, end))
      .map((allocation) => allocation.amountKobo),
  );
  const receivablesKobo = sumValues(
    ledger.sales
      .filter((sale) => sale.date <= end)
      .map((sale) => {
        const paymentsAsOfEnd = sumValues(
          sale.payments.filter((payment) => payment.date <= end).map((payment) => payment.amountKobo),
        );
        return sale.totalKobo - paymentsAsOfEnd;
      }),
  );
  const unpaidExpensesKobo = sumValues(
    ledger.expenses
      .filter((expense) => expense.date <= end)
      .map((expense) => {
        const paymentsAsOfEnd = sumValues(
          expense.payments
            .filter((payment) => payment.date <= end)
            .map((payment) => payment.amountKobo),
        );
        return expense.amountKobo - paymentsAsOfEnd;
      }),
  );

  const operatingDays = countOperatingDays(
    start,
    end,
    ledger.operatingWeekdays,
    ledger.operatingDayOverrides,
  );
  const isOperatingDay =
    ledger.operatingDayOverrides[selectedDate] ??
    ledger.operatingWeekdays.includes(weekdayOf(selectedDate));
  const goalKobo =
    period === "day"
      ? isOperatingDay
        ? ledger.dailySalesGoalKobo
        : 0
      : multiplyKobo(ledger.dailySalesGoalKobo, operatingDays);

  const expenseByCategory = new Map<string, number>();
  for (const expense of expensesInPeriod) {
    expenseByCategory.set(
      expense.category,
      addKobo(expenseByCategory.get(expense.category) ?? 0, expense.amountKobo),
    );
  }
  const expenseShares = [...expenseByCategory.entries()]
    .map(([category, amountKobo]) => ({
      category,
      amountKobo,
      percent: salesKobo > 0 ? (amountKobo / salesKobo) * 100 : null,
    }))
    .sort((a, b) => b.amountKobo - a.amountKobo);

  return {
    salesKobo,
    receivedKobo,
    expensesKobo,
    expensePaymentsKobo,
    allocationsKobo,
    receivablesKobo,
    unpaidExpensesKobo,
    goalKobo,
    operatingDays,
    isOperatingDay,
    saleCount: salesInPeriod.length,
    expenseCount: expensesInPeriod.length,
    expenseShares,
  };
}

export function validateLedgerData(value: unknown): LedgerData {
  if (!isRecord(value) || value.version !== 1) {
    throw new Error("This backup is not a supported FundFlox data file.");
  }

  const overrides = value.operatingDayOverrides ?? {};
  if (
    typeof value.businessName !== "string" ||
    !isKobo(value.dailySalesGoalKobo) ||
    !Array.isArray(value.operatingWeekdays) ||
    value.operatingWeekdays.length === 0 ||
    !value.operatingWeekdays.every(
      (day): day is number => Number.isInteger(day) && day >= 0 && day <= 6,
    ) ||
    new Set(value.operatingWeekdays).size !== value.operatingWeekdays.length ||
    !isOpenDayOverrides(overrides) ||
    !Array.isArray(value.sales) ||
    !Array.isArray(value.expenses) ||
    !Array.isArray(value.allocations)
  ) {
    throw new Error("The backup contains invalid settings or ledger records.");
  }

  const sales = value.sales.map(validateSale);
  const expenses = value.expenses.map(validateExpense);
  const allocations = value.allocations.map(validateAllocation);
  const ids = [
    ...sales.map((record) => record.id),
    ...expenses.map((record) => record.id),
    ...allocations.map((record) => record.id),
  ];
  if (new Set(ids).size !== ids.length) {
    throw new Error("The backup contains duplicate record identifiers.");
  }

  return {
    version: 1,
    businessName: value.businessName,
    dailySalesGoalKobo: value.dailySalesGoalKobo,
    operatingWeekdays: [...value.operatingWeekdays],
    operatingDayOverrides: { ...overrides },
    sales,
    expenses,
    allocations,
  };
}

function validateSale(value: unknown): LedgerSale {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.id) ||
    !isDateKey(value.date) ||
    typeof value.description !== "string" ||
    typeof value.category !== "string" ||
    !isPositiveKobo(value.totalKobo) ||
    !Array.isArray(value.payments)
  ) {
    throw new Error("The backup contains an invalid sale.");
  }
  const payments = value.payments.map(validatePayment);
  validatePaymentTotal(payments, value.totalKobo, value.date);
  return {
    id: value.id,
    date: value.date,
    description: value.description,
    category: value.category,
    totalKobo: value.totalKobo,
    payments,
  };
}

function validateExpense(value: unknown): LedgerExpense {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.id) ||
    !isDateKey(value.date) ||
    typeof value.description !== "string" ||
    typeof value.category !== "string" ||
    !isPositiveKobo(value.amountKobo) ||
    !Array.isArray(value.payments)
  ) {
    throw new Error("The backup contains an invalid expense.");
  }
  const payments = value.payments.map(validatePayment);
  validatePaymentTotal(payments, value.amountKobo, value.date);
  return {
    id: value.id,
    date: value.date,
    description: value.description,
    category: value.category,
    amountKobo: value.amountKobo,
    payments,
  };
}

function validateAllocation(value: unknown): LedgerAllocation {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.id) ||
    !isDateKey(value.date) ||
    typeof value.purpose !== "string" ||
    !isPositiveKobo(value.amountKobo)
  ) {
    throw new Error("The backup contains an invalid set-aside record.");
  }
  return {
    id: value.id,
    date: value.date,
    purpose: value.purpose,
    amountKobo: value.amountKobo,
  };
}

function validatePayment(value: unknown): LedgerPayment {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.id) ||
    !isDateKey(value.date) ||
    !isPositiveKobo(value.amountKobo) ||
    !["cash", "transfer", "pos", "other"].includes(String(value.method))
  ) {
    throw new Error("The backup contains an invalid payment.");
  }
  return {
    id: value.id,
    date: value.date,
    amountKobo: value.amountKobo,
    method: value.method as LedgerPaymentMethod,
  };
}

function validatePaymentTotal(
  payments: readonly LedgerPayment[],
  totalKobo: Kobo,
  recordDate: string,
): void {
  if (payments.some((payment) => payment.date < recordDate)) {
    throw new Error("A payment cannot be dated before its sale or expense.");
  }
  if (sumPayments(payments) > totalKobo) {
    throw new Error("Payments cannot exceed the sale or expense amount.");
  }
}

function getPeriodBounds(period: LedgerPeriod, selectedDate: string): { start: string; end: string } {
  if (!isDateKey(selectedDate)) {
    throw new Error("Select a valid date.");
  }
  const year = Number(selectedDate.slice(0, 4));
  const month = Number(selectedDate.slice(5, 7));
  if (period === "year") {
    return { start: `${year}-01-01`, end: `${year}-12-31` };
  }
  if (period === "month") {
    const lastDay = new Date(year, month, 0).getDate();
    return {
      start: `${year}-${pad(month)}-01`,
      end: `${year}-${pad(month)}-${pad(lastDay)}`,
    };
  }
  return { start: selectedDate, end: selectedDate };
}

function countOperatingDays(
  start: string,
  end: string,
  weekdays: readonly number[],
  overrides: Readonly<Record<string, boolean>>,
): number {
  const startParts = start.split("-").map(Number);
  const endParts = end.split("-").map(Number);
  const current = new Date(startParts[0], startParts[1] - 1, startParts[2]);
  const last = new Date(endParts[0], endParts[1] - 1, endParts[2]);
  let count = 0;
  while (current <= last) {
    const dateKey = `${current.getFullYear()}-${pad(current.getMonth() + 1)}-${pad(current.getDate())}`;
    if (overrides[dateKey] ?? weekdays.includes(current.getDay())) count += 1;
    current.setDate(current.getDate() + 1);
  }
  return count;
}

function weekdayOf(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day).getDay();
}

function sumValues(values: readonly number[]): Kobo {
  return values.reduce((total, value) => addKobo(total, value), 0);
}

function multiplyKobo(amount: Kobo, multiplier: number): Kobo {
  const result = BigInt(amount) * BigInt(multiplier);
  if (result > SAFE_KOBO_LIMIT) throw new Error("Financial total exceeds the supported limit.");
  return Number(result);
}

function isBetween(date: string, start: string, end: string): boolean {
  return date >= start && date <= end;
}

function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function isKobo(value: unknown): value is Kobo {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveKobo(value: unknown): value is Kobo {
  return isKobo(value) && value > 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOpenDayOverrides(value: unknown): value is Record<string, boolean> {
  return isRecord(value) &&
    Object.entries(value).every(([date, isOpen]) => isDateKey(date) && typeof isOpen === "boolean");
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
