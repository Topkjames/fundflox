"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import HeroIllustration from "./HeroIllustration";
import styles from "../landing.module.css";

type CardId = "sales" | "bills" | "safe";
type PlanRowId = "money-in" | "upcoming-bills" | "profit-reserve" | "safe-to-spend";

interface SampleScenario {
  label: string;
  moneyIn: string;
  upcomingBills: string;
  profitReserve: string;
  safeToSpend: string;
}

const SAMPLE_SCENARIOS: readonly SampleScenario[] = [
  {
    label: "Example shop · Daily overview",
    moneyIn: "$4,800",
    upcomingBills: "-$2,650",
    profitReserve: "-$750",
    safeToSpend: "$1,400",
  },
  {
    label: "Busy weekend · Daily overview",
    moneyIn: "$6,450",
    upcomingBills: "-$2,650",
    profitReserve: "-$950",
    safeToSpend: "$2,850",
  },
  {
    label: "Quiet Tuesday · Daily overview",
    moneyIn: "$3,400",
    upcomingBills: "-$2,100",
    profitReserve: "-$450",
    safeToSpend: "$850",
  },
];

const HOW_IT_WORKS_CARDS: readonly {
  id: CardId;
  targetRow: PlanRowId;
  title: string;
  description: string;
  footerLabel: string;
}[] = [
  {
    id: "sales",
    targetRow: "money-in",
    title: "What came in",
    description:
      "See each sale and payment, including what’s been paid in full, paid in part, or is still outstanding.",
    footerLabel: "Sales and payments",
  },
  {
    id: "bills",
    targetRow: "upcoming-bills",
    title: "What you owe",
    description:
      "Keep rent, utilities, subscriptions, and other outgoings in view so upcoming bills don’t catch you off guard.",
    footerLabel: "Bills and expenses",
  },
  {
    id: "safe",
    targetRow: "safe-to-spend",
    title: "What’s safe to spend",
    description:
      "After setting money aside for bills and profit, see what you can put toward your next move.",
    footerLabel: "Profit and spending",
  },
];

const FAQ_ITEMS: readonly { question: string; answer: string }[] = [
  {
    question: "Do I need to know accounting?",
    answer:
      "No. Fundflox is built around the questions business owners ask every day: what came in, what do I owe, and what can I spend?",
  },
  {
    question: "Is Fundflox a bank or an accountant?",
    answer:
      "No. Fundflox is a record-keeping and planning tool. It helps you understand your cash flow so you can decide what to do next.",
  },
  {
    question: "Do I need a credit card to start?",
    answer: "No credit card is required to start your free trial.",
  },
];

function CardIcon({ id }: { id: CardId }) {
  if (id === "sales") {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
        <path d="M3 9.5H21" stroke="currentColor" strokeWidth="1.8" />
        <circle cx="16.5" cy="14" r="1.3" fill="currentColor" />
      </svg>
    );
  }
  if (id === "bills") {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M6 3.5H18C18.8284 3.5 19.5 4.17157 19.5 5V20.5L16.5 18.7L13.5 20.5L10.5 18.7L7.5 20.5L4.5 18.7V5C4.5 4.17157 5.17157 3.5 6 3.5Z"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path d="M8.5 8.5H15.5M8.5 12.5H13.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="4" y="7" width="16" height="13" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M8.5 7V5.5C8.5 4.39543 9.39543 3.5 10.5 3.5H13.5C14.6046 3.5 15.5 4.39543 15.5 5.5V7"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path d="M9.5 13.5H14.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export default function LandingPage({ fontClassName }: { fontClassName: string }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [highlightedCard, setHighlightedCard] = useState<CardId | null>(null);
  const [highlightedRow, setHighlightedRow] = useState<PlanRowId | null>(null);
  const [scenarioIndex, setScenarioIndex] = useState(0);

  const activeScenario = SAMPLE_SCENARIOS[scenarioIndex];

  useEffect(() => {
    if (!highlightedCard) return;
    const timer = window.setTimeout(() => setHighlightedCard(null), 1800);
    return () => window.clearTimeout(timer);
  }, [highlightedCard]);

  useEffect(() => {
    if (!highlightedRow) return;
    const timer = window.setTimeout(() => setHighlightedRow(null), 1800);
    return () => window.clearTimeout(timer);
  }, [highlightedRow]);

  function scrollToSection(sectionId: string) {
    setMobileMenuOpen(false);
    const target = document.getElementById(sectionId);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function handleStepSelect(cardId: CardId) {
    setHighlightedCard(cardId);
    scrollToSection("how-it-works");
  }

  function handleCardLinkSelect(rowId: PlanRowId) {
    setHighlightedRow(rowId);
    scrollToSection("sample-money-plan");
  }

  function cycleSampleScenario() {
    setScenarioIndex((current) => (current + 1) % SAMPLE_SCENARIOS.length);
  }

  return (
    <div className={`${styles.page} ${fontClassName}`}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link className={styles.logoLink} href="/" aria-label="Fundflox home">
            <Image
              className={styles.logo}
              src="/fundflox-logo.png"
              alt="Fundflox"
              width={3774}
              height={1043}
              priority
            />
          </Link>

          <nav className={styles.nav} aria-label="Primary navigation">
            <a
              className={styles.navLink}
              href="#how-it-works"
              onClick={(event) => {
                event.preventDefault();
                scrollToSection("how-it-works");
              }}
            >
              How it works
            </a>
            <a
              className={styles.navLink}
              href="#sample-money-plan"
              onClick={(event) => {
                event.preventDefault();
                scrollToSection("sample-money-plan");
              }}
            >
              Sample money plan
            </a>
            <a
              className={styles.navLink}
              href="#faq"
              onClick={(event) => {
                event.preventDefault();
                scrollToSection("faq");
              }}
            >
              FAQ
            </a>
          </nav>

          <div className={styles.headerRight}>
            <Link className={styles.headerCta} href="/app">
              <span>Open Fundflox</span>
              <span aria-hidden="true">→</span>
            </Link>
            <button
              className={styles.mobileMenuButton}
              type="button"
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              onClick={() => setMobileMenuOpen((open) => !open)}
            >
              <span className={styles.menuBars} aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav
            id="mobile-nav-drawer"
            className={styles.mobileNav}
            aria-label="Mobile navigation"
          >
            <a
              className={styles.mobileNavLink}
              href="#how-it-works"
              onClick={(event) => {
                event.preventDefault();
                scrollToSection("how-it-works");
              }}
            >
              How it works
            </a>
            <a
              className={styles.mobileNavLink}
              href="#sample-money-plan"
              onClick={(event) => {
                event.preventDefault();
                scrollToSection("sample-money-plan");
              }}
            >
              Sample money plan
            </a>
            <a
              className={styles.mobileNavLink}
              href="#faq"
              onClick={(event) => {
                event.preventDefault();
                scrollToSection("faq");
              }}
            >
              FAQ
            </a>
            <Link
              className={styles.mobileNavCta}
              href="/app"
              onClick={() => setMobileMenuOpen(false)}
            >
              Open Fundflox →
            </Link>
          </nav>
        )}
      </header>

      <main>
        {/* Hero section */}
        <section className={styles.heroSection} aria-labelledby="hero-heading">
          <div className={styles.container}>
            <div className={styles.heroGrid}>
              <div className={styles.heroCopy}>
                <p className={styles.eyebrowPill}>
                  <span className={styles.eyebrowDot} aria-hidden="true" />
                  FROM SMALL BUSINESS TO GREAT ONE
                </p>
                <h1 className={styles.heroTitle} id="hero-heading">
                  Know where your
                  <br />
                  money goes.
                </h1>
                <p className={styles.heroLead}>
                  See what came in, what you owe, and what’s safe to spend. Fundflox
                  brings your daily cash flow into focus so you can plan your next
                  move with confidence.
                </p>
                <div className={styles.heroActions}>
                  <Link className={styles.primaryButton} href="/app">
                    <span>Start your free trial</span>
                    <span aria-hidden="true">→</span>
                  </Link>
                  <a
                    className={styles.secondaryButton}
                    href="#how-it-works"
                    onClick={(event) => {
                      event.preventDefault();
                      scrollToSection("how-it-works");
                    }}
                  >
                    See how it works
                  </a>
                </div>
                <p className={styles.heroFinePrint}>No credit card required.</p>
              </div>

              <HeroIllustration />
            </div>
          </div>
        </section>

        {/* Dark green feature strip */}
        <section className={styles.flowStrip} aria-label="Daily cash flow steps">
          <div className={styles.container}>
            <div className={styles.flowStripInner}>
              <span className={styles.flowStripLabel}>YOUR DAILY CASH FLOW</span>
              <div className={styles.flowSteps}>
                <button
                  type="button"
                  className={styles.flowStepButton}
                  onClick={() => handleStepSelect("sales")}
                >
                  <span className={styles.flowStepBadge}>01</span>
                  <span>Connect sales</span>
                </button>
                <button
                  type="button"
                  className={styles.flowStepButton}
                  onClick={() => handleStepSelect("bills")}
                >
                  <span className={styles.flowStepBadge}>02</span>
                  <span>Track outgoings</span>
                </button>
                <button
                  type="button"
                  className={styles.flowStepButton}
                  onClick={() => handleStepSelect("safe")}
                >
                  <span className={styles.flowStepBadge}>03</span>
                  <span>Secure profit</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Section 01: How it works */}
        <section
          className={styles.howSection}
          id="how-it-works"
          aria-labelledby="how-heading"
        >
          <div className={styles.container}>
            <div className={styles.howHeader}>
              <div>
                <p className={styles.sectionEyebrow}>01 / HOW IT WORKS</p>
                <h2 className={styles.sectionTitle} id="how-heading">
                  Three numbers worth knowing.
                </h2>
              </div>
              <p className={styles.howLead}>
                Get the answers you need to make everyday decisions, without having
                to untangle a spreadsheet.
              </p>
            </div>

            <div className={styles.cardsGrid}>
              {HOW_IT_WORKS_CARDS.map((card) => {
                const isHighlighted = highlightedCard === card.id;
                return (
                  <article
                    key={card.id}
                    className={`${styles.infoCard} ${isHighlighted ? styles.infoCardHighlighted : ""}`}
                  >
                    <div className={styles.cardIconTile}>
                      <CardIcon id={card.id} />
                    </div>
                    <h3 className={styles.cardTitle}>{card.title}</h3>
                    <p className={styles.cardDescription}>{card.description}</p>
                    <div className={styles.cardFooter}>
                      <button
                        type="button"
                        className={styles.cardLinkButton}
                        onClick={() => handleCardLinkSelect(card.targetRow)}
                      >
                        {card.footerLabel}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* Section 02: Inside Fundflox / Sample money plan */}
        <section
          className={styles.planSection}
          id="sample-money-plan"
          aria-labelledby="plan-heading"
        >
          <div className={styles.container}>
            <div className={styles.planGrid}>
              <div className={styles.planCopy}>
                <p className={styles.sectionEyebrow}>02 / INSIDE FUNDFLOX</p>
                <h2 className={styles.sectionTitle} id="plan-heading">
                  Meet your daily
                  <br />
                  money plan.
                </h2>
                <p className={styles.planLead}>
                  Before you restock, pay a bill, or set money aside, see how much
                  room you have to move.
                </p>
                <p className={styles.illustrativePill}>
                  Illustrative figures, not a real account.
                </p>
              </div>

              <div className={styles.planCard} aria-live="polite">
                <div className={styles.planCardHeader}>
                  <div>
                    <h3 className={styles.planCardTitle}>Today’s money plan</h3>
                    <p className={styles.planCardSubtitle}>{activeScenario.label}</p>
                  </div>
                  <button
                    type="button"
                    className={styles.sampleDataBadge}
                    onClick={cycleSampleScenario}
                    title="Click to preview another sample day"
                  >
                    SAMPLE DATA
                  </button>
                </div>

                <div className={styles.planRows}>
                  <div
                    className={`${styles.planRow} ${highlightedRow === "money-in" ? styles.planRowHighlighted : ""}`}
                  >
                    <div>
                      <p className={styles.planRowTitle}>Money in</p>
                      <p className={styles.planRowSubtitle}>
                        Sales and payments received
                      </p>
                    </div>
                    <strong className={styles.planRowAmount}>
                      {activeScenario.moneyIn}
                    </strong>
                  </div>

                  <div
                    className={`${styles.planRow} ${highlightedRow === "upcoming-bills" ? styles.planRowHighlighted : ""}`}
                  >
                    <div>
                      <p className={styles.planRowTitle}>Upcoming bills</p>
                      <p className={styles.planRowSubtitle}>
                        Set aside for outgoings
                      </p>
                    </div>
                    <strong className={styles.planRowAmount}>
                      {activeScenario.upcomingBills}
                    </strong>
                  </div>

                  <div
                    className={`${styles.planRow} ${highlightedRow === "profit-reserve" ? styles.planRowHighlighted : ""}`}
                  >
                    <div>
                      <p className={styles.planRowTitle}>Profit reserve</p>
                      <p className={styles.planRowSubtitle}>
                        Set aside for the business
                      </p>
                    </div>
                    <strong className={styles.planRowAmount}>
                      {activeScenario.profitReserve}
                    </strong>
                  </div>
                </div>

                <div
                  className={`${styles.safeSpendBar} ${highlightedRow === "safe-to-spend" ? styles.safeSpendBarHighlighted : ""}`}
                >
                  <span className={styles.safeSpendLabel}>Safe to spend</span>
                  <strong className={styles.safeSpendAmount}>
                    {activeScenario.safeToSpend}
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 03: FAQ */}
        <section className={styles.faqSection} id="faq" aria-labelledby="faq-heading">
          <div className={styles.container}>
            <div className={styles.faqGrid}>
              <div>
                <p className={styles.sectionEyebrow}>03 / GOOD TO KNOW</p>
                <h2 className={styles.sectionTitle} id="faq-heading">
                  A few things
                  <br />
                  you might ask.
                </h2>
              </div>

              <div className={styles.faqList}>
                {FAQ_ITEMS.map((item) => (
                  <article className={styles.faqItem} key={item.question}>
                    <h3 className={styles.faqQuestion}>{item.question}</h3>
                    <p className={styles.faqAnswer}>{item.answer}</p>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Bottom CTA banner */}
        <section className={styles.ctaSection} aria-labelledby="cta-heading">
          <div className={styles.container}>
            <div className={styles.ctaBanner}>
              <div className={styles.ctaCopy}>
                <p className={styles.ctaEyebrow}>GET STARTED</p>
                <h2 className={styles.ctaTitle} id="cta-heading">
                  Make your next move with clarity.
                </h2>
                <p className={styles.ctaSubtitle}>
                  Get a clearer picture of the money you have to work with.
                </p>
              </div>
              <div className={styles.ctaActionGroup}>
                <Link className={styles.ctaButton} href="/app">
                  <span>Start your free trial</span>
                  <span aria-hidden="true">→</span>
                </Link>
                <span className={styles.ctaFinePrint}>No credit card required.</span>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.container}>
          <div className={styles.footerInner}>
            <Link
              className={styles.footerLogoLink}
              href="/"
              aria-label="Fundflox home"
            >
              <Image
                className={styles.footerLogo}
                src="/fundflox-logo.png"
                alt="Fundflox"
                width={3774}
                height={1043}
              />
            </Link>

            <p className={styles.footerTagline}>
              Cash-flow planning for small businesses.
            </p>

            <nav className={styles.footerNav} aria-label="Footer navigation">
              <a
                className={styles.footerLink}
                href="#how-it-works"
                onClick={(event) => {
                  event.preventDefault();
                  scrollToSection("how-it-works");
                }}
              >
                How it works
              </a>
              <a
                className={styles.footerLink}
                href="#sample-money-plan"
                onClick={(event) => {
                  event.preventDefault();
                  scrollToSection("sample-money-plan");
                }}
              >
                Sample money plan
              </a>
              <a
                className={styles.footerLink}
                href="#faq"
                onClick={(event) => {
                  event.preventDefault();
                  scrollToSection("faq");
                }}
              >
                FAQ
              </a>
            </nav>
          </div>
        </div>
      </footer>
    </div>
  );
}
