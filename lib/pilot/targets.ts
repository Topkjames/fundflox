// Daily target split. All money is in kobo (₦1 = 100 kobo).

export type TargetPeriod = "day" | "week" | "month" | "year";

export type Target = {
  id: string;
  name: string;
  important: boolean;
} & (
  | { kind: "fixed"; amountKobo: number; period: TargetPeriod }
  | { kind: "percent"; percent: number } // share of the day's cash received, e.g. tithe
);

export interface TargetShare {
  id: string;
  name: string;
  amountKobo: number;
}

export interface DailySplit {
  funded: TargetShare[];
  queued: TargetShare[];
  leftKobo: number; // left after targets: not the same as profit
}

const PERIOD_DAYS: Record<TargetPeriod, number> = { day: 1, week: 7, month: 30, year: 365 };
const ROUND_UP_KOBO = 500; // ₦5
export const MINIMUM_LEFT_KOBO = 100_000; // ₦1,000

export function dailyShareKobo(target: Target, receivedKobo: number): number {
  if (target.kind === "percent") return Math.round((receivedKobo * target.percent) / 100);
  if (target.period === "day") return target.amountKobo;
  return Math.ceil(target.amountKobo / PERIOD_DAYS[target.period] / ROUND_UP_KOBO) * ROUND_UP_KOBO;
}

// Important targets are paid first, whenever the money covers them in full.
// Other targets must also leave at least ₦1,000; once one does not fit, the rest are queued.
export function splitDailyIncome(targets: readonly Target[], receivedKobo: number): DailySplit {
  const ordered = [...targets].sort((a, b) => Number(b.important) - Number(a.important));
  const funded: TargetShare[] = [];
  const queued: TargetShare[] = [];
  let leftKobo = receivedKobo;
  let othersStopped = false;

  for (const target of ordered) {
    const share = { id: target.id, name: target.name, amountKobo: dailyShareKobo(target, receivedKobo) };
    const minimumLeft = target.important ? 0 : MINIMUM_LEFT_KOBO;
    const fits = leftKobo - share.amountKobo >= minimumLeft;

    if (fits && (target.important || !othersStopped)) {
      funded.push(share);
      leftKobo -= share.amountKobo;
    } else {
      queued.push(share);
      if (!target.important) othersStopped = true;
    }
  }

  return { funded, queued, leftKobo };
}