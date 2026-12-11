"use client";

import { useState, type FormEvent } from "react";
import {
  calculateDemoPlan,
  DEMO_DAILY_TARGET_KOBO,
  wholeNaira,
} from "../../lib/landing/demoMath";
import styles from "../landing.module.css";

const INITIAL_SALES = [
  { id: 1, amountKobo: 500_000 },
  { id: 2, amountKobo: 250_000 },
];
const QUICK_AMOUNTS_NAIRA = [2_000, 5_000, 10_000, 20_000];
const MAX_SALE_NAIRA = 10_000_000;

function formatNaira(kobo: number): string {
  return `₦${wholeNaira(kobo).toLocaleString("en-NG")}`;
}

export default function LandingDemo() {
  const [sales, setSales] = useState(INITIAL_SALES);
  const [typedAmount, setTypedAmount] = useState("");
  const [error, setError] = useState("");
  const [nextSaleId, setNextSaleId] = useState(3);
  const plan = calculateDemoPlan(sales.map(({ amountKobo }) => amountKobo));
  const message = plan.remainingToCoverKobo > 0
    ? `${formatNaira(plan.remainingToCoverKobo)} more to cover today’s bills.`
    : `All bills covered. ${formatNaira(plan.leftAfterBillsKobo)} is yours to use today.`;
  const liveMessage = plan.targetReached ? `Daily target reached. ${message}` : message;

  function addSale(amountNaira: number) {
    setSales((currentSales) => [
      ...currentSales,
      { id: nextSaleId, amountKobo: amountNaira * 100 },
    ]);
    setNextSaleId((currentId) => currentId + 1);
    setError("");
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amountNaira = Number(typedAmount);
    if (
      !Number.isInteger(amountNaira) ||
      amountNaira <= 0 ||
      amountNaira > MAX_SALE_NAIRA
    ) {
      setError("Enter a whole-naira amount from ₦1 to ₦10,000,000.");
      return;
    }

    addSale(amountNaira);
    setTypedAmount("");
  }

  function resetSales() {
    setSales(INITIAL_SALES);
    setNextSaleId(3);
    setTypedAmount("");
    setError("");
  }

  return (
    <section className={styles.demoCard} aria-labelledby="demo-title">
      <header className={styles.demoHeader}>
        <h2 className={styles.demoTitle} id="demo-title">Today’s money plan</h2>
        <span className={styles.sampleTag}>Sample business</span>
      </header>

      <div className={styles.targetLine}>
        <span>Sample daily target</span>
        <strong>{formatNaira(DEMO_DAILY_TARGET_KOBO)}</strong>
      </div>

      <ul className={styles.billList}>
        {plan.bills.map((bill) => {
          const covered = bill.remainingKobo === 0;
          return (
            <li className={styles.bill} key={bill.id}>
              <div className={styles.billHeader}>
                <span className={styles.billName}>{bill.name}</span>
                <span className={styles.billAmount}>
                  {formatNaira(bill.amountKobo)} a day
                </span>
              </div>
              <div
                className={styles.progressTrack}
                role="progressbar"
                aria-label={`${bill.name} covered`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={bill.progressPercent}
              >
                <div
                  className={`${styles.progressFill} ${covered ? styles.progressFillCovered : ""}`}
                  style={{ width: `${bill.progressPercent}%` }}
                />
              </div>
              <div className={styles.billStatus}>
                <span>{bill.targetPercent}% of target</span>
                <span className={covered ? styles.coveredText : ""}>
                  {covered ? "Covered" : `${formatNaira(bill.remainingKobo)} to go`}
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      <div className={styles.leftover}>
        <span>Left for you after bills: food, transport, savings</span>
        <span className={styles.leftoverAmount}>{formatNaira(plan.leftAfterBillsKobo)}</span>
      </div>

      <p className={styles.salesTotal}>{formatNaira(plan.totalSalesKobo)}</p>
      <p className={styles.salesCaption}>
        sales today. Each bill shows its share of a ₦50,000 daily sales target.
      </p>
      <p className={styles.message} aria-live="polite">{liveMessage}</p>

      <div>
        <span className={styles.controlsLabel}>Add a sale</span>
        <div className={styles.amountButtons}>
          {QUICK_AMOUNTS_NAIRA.map((amount) => (
            <button
              className={styles.amountButton}
              key={amount}
              type="button"
              onClick={() => addSale(amount)}
              aria-label={`Add sale of ${formatNaira(amount * 100)}`}
            >
              + {formatNaira(amount * 100)}
            </button>
          ))}
        </div>

        <form className={styles.entryForm} onSubmit={handleSubmit} noValidate>
          <div className={styles.amountField}>
            <label htmlFor="demo-sale-amount">Or type your own sale amount (₦)</label>
            <input
              id="demo-sale-amount"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_SALE_NAIRA}
              step={1}
              value={typedAmount}
              onChange={(event) => {
                setTypedAmount(event.target.value);
                setError("");
              }}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "demo-sale-error" : undefined}
            />
          </div>
          <button className={styles.addButton} type="submit">Add sale</button>
          {error && <p className={styles.error} id="demo-sale-error" role="alert">{error}</p>}
        </form>
      </div>

      <ul className={styles.saleHistory} aria-label="Recent sales">
        {sales.slice(-4).reverse().map(({ id, amountKobo }) => (
          <li className={styles.saleRow} key={id}>
            <span>Sale</span>
            <span>{formatNaira(amountKobo)}</span>
          </li>
        ))}
      </ul>

      <button className={styles.resetButton} type="button" onClick={resetSales}>
        Start over
      </button>
    </section>
  );
}
