"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatNaira, nairaToKobo } from "../../lib/finance/money";
import {
  allocateSundayBreakReserve,
  calculateFundSummary,
  groupEntriesByMonthAndWeek,
  type DailyTargetEntry,
} from "../../lib/pilot/docxFeatures";
import type { LedgerSale } from "../../lib/pilot/ledger";
import {
  dailyShareKobo,
  splitDailyIncome,
  type Target,
  type TargetPeriod,
} from "../../lib/pilot/targets";

interface QueuedEntry {
  id: string;
  targetId: string;
  name: string;
  amountKobo: number;
  date: string;
}

interface TargetsWorkspaceProps {
  userId: string;
  selectedDate: string;
  dailyExpectedKobo: number;
  sales: readonly LedgerSale[];
  waitingVoiceNotesCount: number;
  onGoToVoiceNotes: () => void;
}

const DEFAULT_TARGETS: Target[] = [
  { id: "t_rent", name: "Shop Rent", important: true, kind: "fixed", amountKobo: 25_000_000, period: "year" },
  { id: "t_power", name: "Electricity/Fuel", important: true, kind: "fixed", amountKobo: 4_000_000, period: "month" },
  { id: "t_feed", name: "Feeding", important: false, kind: "fixed", amountKobo: 5_000_000, period: "month" },
  { id: "t_trans", name: "Transport", important: true, kind: "fixed", amountKobo: 3_000_000, period: "month" },
  { id: "t_tithe", name: "Tithe", important: true, kind: "percent", percent: 10 },
];

export default function TargetsWorkspace({
  userId,
  selectedDate,
  dailyExpectedKobo,
  sales,
  waitingVoiceNotesCount,
  onGoToVoiceNotes,
}: TargetsWorkspaceProps) {
  const storageKey = `fundflox.targets.v1.${userId}`;
  const queueKey = `fundflox.targets.queue.v1.${userId}`;

  const [targets, setTargets] = useState<Target[]>(() => {
    if (typeof window === "undefined") return DEFAULT_TARGETS;
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed as Target[];
      }
    } catch {
      // ignore storage read error
    }
    return DEFAULT_TARGETS;
  });

  const [manualQueue, setManualQueue] = useState<QueuedEntry[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = window.localStorage.getItem(queueKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed as QueuedEntry[];
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [queueOverride, setQueueOverride] = useState<boolean | null>(null);
  const [revealedAmountIds, setRevealedAmountIds] = useState<Record<string, boolean>>({});
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedHistoryTargetId, setSelectedHistoryTargetId] = useState<string | null>(null);
  const [expandedMonthKeys, setExpandedMonthKeys] = useState<Record<string, boolean>>({});

  // Form state
  const [targetName, setTargetName] = useState("");
  const [targetKind, setTargetKind] = useState<"fixed" | "percent">("fixed");
  const [targetAmount, setTargetAmount] = useState("");
  const [targetPeriod, setTargetPeriod] = useState<TargetPeriod>("month");
  const [targetImportant, setTargetImportant] = useState(true);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(targets));
    } catch {
      // ignore
    }
  }, [storageKey, targets]);

  useEffect(() => {
    try {
      window.localStorage.setItem(queueKey, JSON.stringify(manualQueue));
    } catch {
      // ignore
    }
  }, [queueKey, manualQueue]);

  // Cash received on selectedDate (excludes unpaid credit)
  const receivedTodayKobo = useMemo(
    () =>
      sales
        .flatMap((s) => s.payments)
        .filter((p) => p.date === selectedDate)
        .reduce((sum, p) => sum + p.amountKobo, 0),
    [sales, selectedDate],
  );

  // Auto-enable "Include queues" when today's income exceeds daily target and queue has items
  const autoIncludeQueues =
    dailyExpectedKobo > 0 && receivedTodayKobo > dailyExpectedKobo && manualQueue.length > 0;
  const includeQueues = queueOverride ?? autoIncludeQueues;

  const effectiveTargets = useMemo(() => {
    if (!includeQueues || manualQueue.length === 0) return targets;
    const queuedAsTargets: Target[] = manualQueue.map((q) => ({
      id: `q_${q.id}`,
      name: `${q.name} (Queued ${q.date})`,
      important: false,
      kind: "fixed",
      amountKobo: q.amountKobo,
      period: "day",
    }));
    return [...targets, ...queuedAsTargets];
  }, [targets, includeQueues, manualQueue]);

  const split = useMemo(
    () => splitDailyIncome(effectiveTargets, receivedTodayKobo),
    [effectiveTargets, receivedTodayKobo],
  );

  const summary = useMemo(
    () => calculateFundSummary(split, receivedTodayKobo, dailyExpectedKobo),
    [split, receivedTodayKobo, dailyExpectedKobo],
  );

  const fixedDailyShareSumKobo = useMemo(
    () =>
      targets
        .filter((t) => t.kind === "fixed")
        .reduce((sum, t) => sum + dailyShareKobo(t, receivedTodayKobo), 0),
    [targets, receivedTodayKobo],
  );

  const sundayReserve = useMemo(
    () => allocateSundayBreakReserve(split.leftKobo, fixedDailyShareSumKobo),
    [split.leftKobo, fixedDailyShareSumKobo],
  );

  // Historical entries per target across all payment dates
  const targetHistoryMonths = useMemo(() => {
    if (!selectedHistoryTargetId) return [];
    const target = targets.find((t) => t.id === selectedHistoryTargetId);
    if (!target) return [];

    const cashByDate = new Map<string, number>();
    for (const sale of sales) {
      for (const p of sale.payments) {
        cashByDate.set(p.date, (cashByDate.get(p.date) ?? 0) + p.amountKobo);
      }
    }

    const entries: DailyTargetEntry[] = [...cashByDate.entries()].map(([date, cashKobo]) => ({
      date,
      amountKobo: dailyShareKobo(target, cashKobo),
    }));

    return groupEntriesByMonthAndWeek(entries);
  }, [selectedHistoryTargetId, targets, sales]);

  function handleAddTarget(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    const name = targetName.trim();
    if (!name) {
      setFormError("Target name is required.");
      return;
    }

    if (targetKind === "percent") {
      const pct = Number(targetAmount);
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
        setFormError("Enter a percentage between 0.1 and 100.");
        return;
      }
      const next: Target = {
        id: `t_${Date.now()}`,
        name,
        important: targetImportant,
        kind: "percent",
        percent: pct,
      };
      setTargets((prev) => [...prev, next]);
    } else {
      let amountKobo: number;
      try {
        amountKobo = nairaToKobo(targetAmount.trim());
      } catch {
        setFormError("Enter a valid Naira amount.");
        return;
      }
      const next: Target = {
        id: `t_${Date.now()}`,
        name,
        important: targetImportant,
        kind: "fixed",
        amountKobo,
        period: targetPeriod,
      };
      setTargets((prev) => [...prev, next]);
    }

    setTargetName("");
    setTargetAmount("");
    setShowAddForm(false);
  }

  function handleDeleteTarget(id: string) {
    setTargets((prev) => prev.filter((t) => t.id !== id));
    if (selectedHistoryTargetId === id) setSelectedHistoryTargetId(null);
  }

  function saveTodayUnfundedToQueue() {
    if (split.queued.length === 0) return;
    const newItems: QueuedEntry[] = split.queued.map((q) => ({
      id: `${selectedDate}_${q.id}_${Date.now()}`,
      targetId: q.id,
      name: q.name,
      amountKobo: q.amountKobo,
      date: selectedDate,
    }));
    setManualQueue((prev) => [...prev, ...newItems]);
  }

  return (
    <div style={{ display: "grid", gap: "16px" }}>
      {waitingVoiceNotesCount > 0 && (
        <div className="notice notice-warning" role="status">
          <span>
            <strong>{waitingVoiceNotesCount} voice note{waitingVoiceNotesCount === 1 ? "" : "s"} still waiting</strong>{" "}
            — your daily total may be incomplete until entered.
          </span>
          <button type="button" className="text-button" onClick={onGoToVoiceNotes}>
            Review voice notes →
          </button>
        </div>
      )}

      {/* Top Expectancy & Controls */}
      <section className="panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">DAILY EXPECTANCY · {selectedDate}</span>
            <h2>
              Daily expected fund:{" "}
              {dailyExpectedKobo > 0 ? formatNaira(dailyExpectedKobo) : "Not set"}
            </h2>
            <p className="field-note">
              Consider using 50%–60% of what is a normal daily income for your business, so that bad days will be rare.
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem", fontWeight: 700 }}>
              <input
                type="checkbox"
                checked={includeQueues}
                onChange={(e) => setQueueOverride(e.target.checked)}
              />
              Include queues ({manualQueue.length})
            </label>
            <button
              type="button"
              className="button button-primary"
              onClick={() => setShowAddForm((v) => !v)}
            >
              Add Target ＋
            </button>
          </div>
        </div>

        {showAddForm && (
          <form
            className="settings-form"
            onSubmit={handleAddTarget}
            style={{ marginTop: "16px", paddingTop: "16px", borderTop: "1px solid var(--line)" }}
          >
            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr", gap: "10px" }}>
              <label>
                Target name
                <input
                  value={targetName}
                  onChange={(e) => setTargetName(e.target.value)}
                  placeholder="e.g. Shop Rent, Fuel, Tithe"
                  required
                />
              </label>
              <label>
                Type
                <select
                  value={targetKind}
                  onChange={(e) => setTargetKind(e.target.value as "fixed" | "percent")}
                >
                  <option value="fixed">Fixed (₦)</option>
                  <option value="percent">Percent (%)</option>
                </select>
              </label>
              <label>
                {targetKind === "fixed" ? "Amount (₦)" : "Percent (%)"}
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(e.target.value)}
                  placeholder={targetKind === "fixed" ? "250000" : "10"}
                  required
                />
              </label>
              {targetKind === "fixed" && (
                <label>
                  Period
                  <select
                    value={targetPeriod}
                    onChange={(e) => setTargetPeriod(e.target.value as TargetPeriod)}
                  >
                    <option value="day">Daily (1 day)</option>
                    <option value="week">Weekly (7 days)</option>
                    <option value="month">Monthly (30 days)</option>
                    <option value="year">Yearly (365 days)</option>
                  </select>
                </label>
              )}
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={targetImportant}
                onChange={(e) => setTargetImportant(e.target.checked)}
              />
              Important target (On = settled first even on low-income days; Off = enters queue first)
            </label>
            {formError && <p className="form-error">{formError}</p>}
            <div style={{ display: "flex", gap: "8px" }}>
              <button type="submit" className="button button-primary">
                Save target
              </button>
              <button
                type="button"
                className="button button-outline"
                onClick={() => setShowAddForm(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Daily Split + Fund Summary */}
      <section className="plan-layout">
        <div className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">DAILY TARGET SPLIT</span>
              <h2>Total income for today: {formatNaira(receivedTodayKobo)}</h2>
            </div>
            <span className="icon-tile">%</span>
          </div>
          <p className="field-note" style={{ marginTop: "6px" }}>
            Percentages (%) are shown by default. Click &ldquo;View amount&rdquo; on any row to expand its ₦ figure.
          </p>

          <div className="transaction-list" style={{ marginTop: "12px" }}>
            {split.funded.length === 0 ? (
              <p className="muted">No targets funded yet for {selectedDate}.</p>
            ) : (
              split.funded.map((share) => {
                const pct =
                  receivedTodayKobo > 0
                    ? ((share.amountKobo / receivedTodayKobo) * 100).toFixed(2)
                    : "0.00";
                const revealed = Boolean(revealedAmountIds[share.id]);
                return (
                  <div className="transaction-row" key={share.id}>
                    <div className="transaction-main">
                      <strong>{share.name}</strong>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                      <strong>{pct}%</strong>
                      {revealed && <span className="type-pill sale">{formatNaira(share.amountKobo)}</span>}
                      <button
                        type="button"
                        className="text-button"
                        onClick={() =>
                          setRevealedAmountIds((prev) => ({
                            ...prev,
                            [share.id]: !prev[share.id],
                          }))
                        }
                      >
                        {revealed ? "Hide amount" : "View amount"}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div
            style={{
              marginTop: "14px",
              paddingTop: "12px",
              borderTop: "2px solid var(--line)",
              display: "flex",
              justifyContent: "space-between",
              fontWeight: 700,
            }}
          >
            <span>Total Targets Funded</span>
            <span>
              {formatNaira(summary.targetsTotalKobo)} ({summary.targetsPercent.toFixed(2)}%)
            </span>
          </div>
        </div>

        <div className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">FUND SUMMARY</span>
              <h2>Left after targets (not profit)</h2>
            </div>
            <span className="icon-tile">₦</span>
          </div>

          <div className="transaction-list" style={{ marginTop: "12px" }}>
            <div className="transaction-row">
              <div className="transaction-main">
                <strong>Left after targets (Business Savings Account)</strong>
              </div>
              <div className="transaction-amount">
                <strong className="sale">{formatNaira(summary.leftAfterTargetsKobo)}</strong>
                <span>{summary.leftPercent.toFixed(2)}%</span>
              </div>
            </div>
            <div className="transaction-row">
              <div className="transaction-main">
                <span>— Includes Extra (Above Daily Target)</span>
              </div>
              <div className="transaction-amount">
                <strong>{formatNaira(summary.extraAboveTargetKobo)}</strong>
                <span>{summary.extraPercent.toFixed(2)}%</span>
              </div>
            </div>
            <div className="transaction-row">
              <div className="transaction-main">
                <span>— Base Unallocated Funds (Within Target)</span>
              </div>
              <div className="transaction-amount">
                <strong>{formatNaira(summary.baseUnallocatedKobo)}</strong>
                <span>{summary.baseUnallocatedPercent.toFixed(2)}%</span>
              </div>
            </div>
            <div className="transaction-row">
              <div className="transaction-main">
                <strong>Sundays &amp; Break-Day Reserve</strong>
                <p>Working days fund today → queue → Sunday/break share</p>
              </div>
              <div className="transaction-amount">
                <strong>{formatNaira(sundayReserve.allocatedToSundayKobo)}</strong>
                <span>
                  of {formatNaira(sundayReserve.sundayShareKobo)} target
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Queue + Target Admin & History */}
      <section className="plan-layout">
        <div className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">QUEUE ({split.queued.length + manualQueue.length})</span>
              <h2>Unsettled targets</h2>
            </div>
            {split.queued.length > 0 && (
              <button type="button" className="button button-outline" onClick={saveTodayUnfundedToQueue}>
                Save today&apos;s {split.queued.length} to queue
              </button>
            )}
          </div>
          {split.queued.length === 0 && manualQueue.length === 0 ? (
            <p className="muted">All targets for today are settled.</p>
          ) : (
            <div className="transaction-list" style={{ marginTop: "10px" }}>
              {split.queued.map((q) => (
                <div className="transaction-row" key={`today_${q.id}`}>
                  <div className="transaction-main">
                    <strong>{q.name}</strong>
                    <p>{selectedDate} · Must be sorted out</p>
                  </div>
                  <div className="transaction-amount">
                    <strong className="expense">{formatNaira(q.amountKobo)}</strong>
                  </div>
                </div>
              ))}
              {manualQueue.map((q) => (
                <div className="transaction-row" key={q.id}>
                  <div className="transaction-main">
                    <strong>{q.name}</strong>
                    <p>Queued from {q.date} · Must be sorted out</p>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <strong className="expense">{formatNaira(q.amountKobo)}</strong>
                    <button
                      type="button"
                      className="text-button button-delete"
                      onClick={() => setManualQueue((prev) => prev.filter((item) => item.id !== q.id))}
                    >
                      Clear
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">ADMIN · PERMANENT TARGETS ({targets.length})</span>
              <h2>Click any target for Weekly &amp; Monthly history</h2>
            </div>
          </div>

          <div className="transaction-list" style={{ marginTop: "10px" }}>
            {targets.map((t) => (
              <div className="transaction-row" key={t.id}>
                <div
                  className="transaction-main"
                  style={{ cursor: "pointer" }}
                  onClick={() =>
                    setSelectedHistoryTargetId((curr) => (curr === t.id ? null : t.id))
                  }
                >
                  <div>
                    <strong>{t.name}</strong>
                    <span className={`type-pill ${t.important ? "sale" : "allocation"}`}>
                      {t.important ? "Important" : "Queueable"}
                    </span>
                  </div>
                  <p>
                    {t.kind === "percent"
                      ? `${t.percent}% of daily cash received`
                      : `${formatNaira(t.amountKobo)} / ${t.period} (${formatNaira(dailyShareKobo(t, receivedTodayKobo))} / day)`}
                  </p>
                </div>
                <button
                  type="button"
                  className="text-button button-delete"
                  onClick={() => handleDeleteTarget(t.id)}
                >
                  Delete
                </button>
              </div>
            ))}
          </div>

          {selectedHistoryTargetId && (
            <div style={{ marginTop: "16px", paddingTop: "14px", borderTop: "1px solid var(--line)" }}>
              <span className="eyebrow">TARGET HISTORY</span>
              {targetHistoryMonths.length === 0 ? (
                <p className="muted">No recorded cash-in dates yet for this target.</p>
              ) : (
                targetHistoryMonths.map((month, idx) => {
                  const isExpanded = expandedMonthKeys[month.monthKey] ?? idx === 0;
                  return (
                    <div key={month.monthKey} style={{ marginTop: "12px" }}>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() =>
                          setExpandedMonthKeys((prev) => ({
                            ...prev,
                            [month.monthKey]: !isExpanded,
                          }))
                        }
                      >
                        Total for {month.monthLabel}: {formatNaira(month.totalKobo)}{" "}
                        {isExpanded ? "▾" : "▸ (expand weeks)"}
                      </button>
                      {isExpanded &&
                        month.weeks.map((w) => (
                          <div key={w.weekNumber} style={{ marginTop: "8px", paddingLeft: "10px" }}>
                            <strong>Week ({w.weekNumber})</strong>
                            {w.entries.map((entry) => (
                              <div
                                key={entry.date}
                                style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem" }}
                              >
                                <span>{entry.date}</span>
                                <span>{formatNaira(entry.amountKobo)}</span>
                              </div>
                            ))}
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                fontWeight: 700,
                                fontSize: "0.85rem",
                                borderTop: "1px solid var(--line)",
                                marginTop: "4px",
                                paddingTop: "4px",
                              }}
                            >
                              <span>Total for week ({w.weekNumber})</span>
                              <span>{formatNaira(w.totalKobo)}</span>
                            </div>
                          </div>
                        ))}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
