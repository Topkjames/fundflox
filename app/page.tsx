import type { Metadata } from "next";
import { Atkinson_Hyperlegible, Source_Serif_4 } from "next/font/google";
import LandingDemo from "./_landing/LandingDemo";
import LandingShell from "./_landing/LandingShell";
import styles from "./landing.module.css";

const atkinson = Atkinson_Hyperlegible({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-atkinson",
  display: "swap",
});

const sourceSerif = Source_Serif_4({
  subsets: ["latin"],
  weight: ["400", "600", "700"],
  variable: "--font-source-serif",
  display: "swap",
});

export const metadata: Metadata = {
  title: "FundFlox | Every naira has a responsibility",
  description:
    "Know what you earned, what you owe, and what is truly yours to spend, every single day.",
};

export default function Home() {
  return (
    <LandingShell fontClassName={`${atkinson.variable} ${sourceSerif.variable}`}>
      <main className={styles.main}>
        <section className={styles.hero} aria-labelledby="home-headline">
          <div className={styles.heroCopy}>
            <h1 className={styles.headline} id="home-headline">
              Every naira has a responsibility.
            </h1>
            <p className={styles.lead}>
              Know what you earned, what you owe, and what is truly yours to
              spend, every single day. FundFlox turns your rent, power and bills
              into a daily amount your business can plan around.
            </p>
            <div className={styles.heroActions}>
              <a className={styles.primaryButton} href="/app">Start free</a>
              <a className={styles.secondaryButton} href="#how">See how it works</a>
            </div>
            <p className={styles.finePrint}>
              Made for any small business that earns and spends every day. Works
              on your phone.
            </p>
          </div>
          <LandingDemo />
        </section>

        <section className={styles.how} id="how" aria-label="How FundFlox works">
          <div className={styles.points}>
            <article className={styles.point}>
              <h2>What came in</h2>
              <p>
                Every sale and payment in one place, whether the customer paid
                in full, paid part, or has not paid yet.
              </p>
            </article>
            <article className={styles.point}>
              <h2>What you owe</h2>
              <p>
                Rent, power, subscriptions and customer balances become a daily
                amount you can actually plan around.
              </p>
            </article>
            <article className={styles.point}>
              <h2>What is safe to spend</h2>
              <p>
                Money set aside for bills is kept apart from money that is
                yours, so rent never gets spent by mistake.
              </p>
            </article>
          </div>
        </section>
        <footer className={styles.footer}>
          <p>
            The figures above are a sample. FundFlox is a record-keeping and
            planning tool, not a bank or an accountant.
          </p>
        </footer>
      </main>
    </LandingShell>
  );
}
