import { formatNaira } from "../finance/money";
import {
  calculateLedgerSummary,
  LedgerSummaryInput,
  LedgerPeriod,
} from "./ledger";

export function answerWorkSphere(
  question: string,
  ledger: LedgerSummaryInput,
  period: LedgerPeriod,
  selectedDate: string,
): string {
  const query = question.trim().toLowerCase();
  const summary = calculateLedgerSummary(ledger, period, selectedDate);
  const range = period === "day" ? "on the selected day" : `in the selected ${period}`;

  if (!query) {
    return "Ask me about your sales, cash received, expenses, customer balances, set-asides, or sales goal.";
  }

  if (/\b(help|what can you do|what do you know)\b/.test(query)) {
    return "I can summarize the records saved here: sales, payments received, expenses, unpaid balances, set-asides, and your sales goal. Try asking “How much did I sell?” or “What do customers still owe?”";
  }

  if (/\b(profit|profitable|net income)\b/.test(query)) {
    const difference = summary.salesKobo - summary.expensesKobo;
    return `Recorded sales were ${formatNaira(summary.salesKobo)} and recorded expenses were ${formatNaira(summary.expensesKobo)} ${range}. Their difference is ${formatNaira(difference)}, but I can’t call that profit: other costs or records may be missing, and customer payments are tracked separately.`;
  }

  if (/\b(customer|customers|receivable|receivables|owed to me|owe me)\b/.test(query)) {
    return `Customers still owe ${formatNaira(summary.receivablesKobo)} as of ${selectedDate}. This is calculated from sales recorded up to that date minus customer payments received by then.`;
  }

  if (/\b(supplier|suppliers|unpaid expense|unpaid expenses|expense balance|bill balance|owe)\b/.test(query)) {
    if (/\b(both|all balances|everything owed)\b/.test(query)) {
      return `As of ${selectedDate}, customers owe ${formatNaira(summary.receivablesKobo)} and unpaid recorded expenses total ${formatNaira(summary.unpaidExpensesKobo)}.`;
    }
    return `Unpaid recorded expenses total ${formatNaira(summary.unpaidExpensesKobo)} as of ${selectedDate}.`;
  }

  if (/\b(set aside|set-aside|allocation|allocations|reserve|reserves)\b/.test(query)) {
    return `You recorded ${formatNaira(summary.allocationsKobo)} in set-asides ${range}. These are planning amounts; they are not counted as expenses or payments.`;
  }

  if (/\b(goal|target|progress|on track)\b/.test(query)) {
    if (summary.goalKobo === 0) {
      return "There is no sales goal for this selected date because it is not scheduled as an operating day. You can mark the date open on the dashboard.";
    }
    const percent = Math.round((summary.salesKobo / summary.goalKobo) * 100);
    const remaining = Math.max(0, summary.goalKobo - summary.salesKobo);
    return `Sales are ${formatNaira(summary.salesKobo)} against a goal of ${formatNaira(summary.goalKobo)} ${range} (${percent}% reached). ${remaining > 0 ? `${formatNaira(remaining)} more in sales would reach the goal.` : "You have reached the sales goal."} This is a sales target, not a profit target.`;
  }

  if (/\b(highest|largest|biggest|top|category|categories|where.*spent)\b/.test(query)) {
    const [topExpense] = summary.expenseShares;
    if (!topExpense) return `There are no recorded expenses ${range}.`;
    return `Your largest recorded expense category ${range} is ${topExpense.category} at ${formatNaira(topExpense.amountKobo)}${topExpense.percent === null ? "." : ` (${topExpense.percent.toFixed(1)}% of sales).`}`;
  }

  if (/\b(received|collected|cash in|cash received|payment|payments)\b/.test(query)) {
    return `Customer payments received ${range} total ${formatNaira(summary.receivedKobo)}. These are cash collections, not additional sales.`;
  }

  if (/\b(expenses?|spend|spent|spending|costs?|paid out)\b/.test(query)) {
    return `Expenses recorded as incurred total ${formatNaira(summary.expensesKobo)} ${range}. Actual expense payments made in that period total ${formatNaira(summary.expensePaymentsKobo)}.`;
  }

  if (/\b(sales?|sold|sell|revenue|income|earnings)\b/.test(query)) {
    return `Sales recorded ${range} total ${formatNaira(summary.salesKobo)} across ${summary.saleCount} sale${summary.saleCount === 1 ? "" : "s"}. Cash received is tracked separately at ${formatNaira(summary.receivedKobo)}.`;
  }

  return `I can only answer from the records saved in this browser. For the selected ${period}, try asking about sales, cash received, expenses, customer balances, set-asides, or your sales goal.`;
}
