"use client";

import { useEffect, useMemo, useState } from "react";
import { formatNaira } from "../../lib/finance/money";
import { isCreditOverdue } from "../../lib/pilot/docxFeatures";
import { outstandingSaleKobo, sumPayments, type LedgerSale } from "../../lib/pilot/ledger";

interface CreditListPanelProps {
  userId: string;
  selectedDate: string;
  sales: readonly LedgerSale[];
  canWrite: boolean;
  onConfirmFullPayment: (sale: LedgerSale) => string | null;
  onUndoLastPayment: (saleId: string, paymentId: string) => void;
  onOpenPartPayment: (saleId: string) => void;
}

export default function CreditListPanel({
  userId,
  selectedDate,
  sales,
  canWrite,
  onConfirmFullPayment,
  onUndoLastPayment,
  onOpenPartPayment,
}: CreditListPanelProps) {
  const storageKey = `fundflox.credit.notRecovered.v1.${userId}`;
  const [notRecoveredIds, setNotRecoveredIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed as string[];
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [confirmingSale, setConfirmingSale] = useState<LedgerSale | null>(null);
  const [lastConfirmed, setLastConfirmed] = useState<{
    saleId: string;
    paymentId: string;
    description: string;
    amountKobo: number;
  } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(notRecoveredIds));
    } catch {
      // ignore
    }
  }, [storageKey, notRecoveredIds]);

  const creditSales = useMemo(
    () =>
      sales.filter(
        (s) => outstandingSaleKobo(s) > 0 && !notRecoveredIds.includes(s.id),
      ),
    [sales, notRecoveredIds],
  );

  const notRecoveredSales = useMemo(
    () =>
      sales.filter(
        (s) => outstandingSaleKobo(s) > 0 && notRecoveredIds.includes(s.id),
      ),
    [sales, notRecoveredIds],
  );

  const overdueCount = useMemo(
    () =>
      creditSales.filter((s) =>
        isCreditOverdue(s.date, selectedDate, outstandingSaleKobo(s)),
      ).length,
    [creditSales, selectedDate],
  );

  function handleConfirmYes() {
    if (!confirmingSale) return;
    const outstanding = outstandingSaleKobo(confirmingSale);
    const paymentId = onConfirmFullPayment(confirmingSale);
    if (paymentId) {
      setLastConfirmed({
        saleId: confirmingSale.id,
        paymentId,
        description: confirmingSale.description,
        amountKobo: outstanding,
      });
    }
    setConfirmingSale(null);
  }

  function handleUndo() {
    if (!lastConfirmed) return;
    onUndoLastPayment(lastConfirmed.saleId, lastConfirmed.paymentId);
    setLastConfirmed(null);
  }

  return (
    <div style={{ display: "grid", gap: "16px" }}>
      {overdueCount > 0 && (
        <div className="notice notice-warning" role="alert">
          <strong>
            {overdueCount} credit sale{overdueCount === 1 ? " is" : "s are"} overdue (3+ days unpaid).
          </strong>{" "}
          Follow up with the customer or mark unrecoverable debt as &ldquo;Not recovered&rdquo;.
        </div>
      )}

      {lastConfirmed && (
        <div className="notice" role="status">
          <span>
            Confirmed full payment of <strong>{formatNaira(lastConfirmed.amountKobo)}</strong> for{" "}
            {lastConfirmed.description}.
          </span>
          <button type="button" className="text-button" onClick={handleUndo}>
            Undo confirmation
          </button>
        </div>
      )}

      <section className="panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">SEPARATE CREDIT LIST</span>
            <h2>Unpaid &amp; partial credit sales ({creditSales.length})</h2>
          </div>
          <span className="icon-tile">◷</span>
        </div>
        <p className="field-note" style={{ marginTop: "6px" }}>
          Credit sales are not shared to targets until cash is received. After 3 days, unpaid credit is marked Overdue.
        </p>

        {creditSales.length === 0 ? (
          <p className="muted">No open customer credit balances.</p>
        ) : (
          <div className="transaction-list" style={{ marginTop: "12px" }}>
            {creditSales.map((sale) => {
              const paid = sumPayments(sale.payments);
              const outstanding = outstandingSaleKobo(sale);
              const overdue = isCreditOverdue(sale.date, selectedDate, outstanding);
              return (
                <div className="transaction-row" key={sale.id}>
                  <div className="transaction-main">
                    <div>
                      <strong>{sale.description}</strong>
                      {overdue ? (
                        <span className="type-pill expense">Overdue (3+ days)</span>
                      ) : (
                        <span className="type-pill allocation">Credit</span>
                      )}
                    </div>
                    <p>
                      Sale date: {sale.date} · Total {formatNaira(sale.totalKobo)} · Paid{" "}
                      {formatNaira(paid)}
                    </p>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <strong className="expense">{formatNaira(outstanding)} due</strong>
                    <button
                      type="button"
                      className="button button-primary"
                      disabled={!canWrite}
                      onClick={() => setConfirmingSale(sale)}
                    >
                      Paid in full
                    </button>
                    <button
                      type="button"
                      className="button button-outline"
                      disabled={!canWrite}
                      onClick={() => onOpenPartPayment(sale.id)}
                    >
                      Part pay
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setNotRecoveredIds((prev) => [...prev, sale.id])}
                    >
                      Not recovered
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {notRecoveredSales.length > 0 && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">WRITTEN OFF</span>
              <h2>Not recovered ({notRecoveredSales.length})</h2>
            </div>
          </div>
          <p className="field-note">Debts marked &ldquo;Not recovered&rdquo; never count as income.</p>
          <div className="transaction-list" style={{ marginTop: "8px" }}>
            {notRecoveredSales.map((sale) => (
              <div className="transaction-row" key={sale.id}>
                <div className="transaction-main">
                  <strong>{sale.description}</strong>
                  <p>{sale.date} · Unpaid balance {formatNaira(outstandingSaleKobo(sale))}</p>
                </div>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setNotRecoveredIds((prev) => prev.filter((id) => id !== sale.id))}
                >
                  Restore to credit list
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {confirmingSale && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirm-credit-title">
          <div className="entry-modal">
            <div className="modal-heading">
              <div>
                <span className="eyebrow">CONFIRM FULL PAYMENT</span>
                <h2 id="confirm-credit-title">Has this customer paid in full?</h2>
              </div>
              <button
                type="button"
                className="close-button"
                aria-label="Close"
                onClick={() => setConfirmingSale(null)}
              >
                ×
              </button>
            </div>
            <p className="muted">
              Confirming will record{" "}
              <strong>{formatNaira(outstandingSaleKobo(confirmingSale))}</strong> as cash received
              today ({selectedDate}) for <strong>{confirmingSale.description}</strong>.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="button button-light"
                onClick={() => setConfirmingSale(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={handleConfirmYes}
              >
                Yes, confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
