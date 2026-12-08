
# FundFlox

**Smarter money management for growing businesses.**

FundFlox is a business financial management platform designed to help
small businesses track their money, plan financial allocations, manage
obligations and understand their financial performance.

## Product Vision

Make financial management more understandable, organised and accessible
for growing businesses, starting in Nigeria.

## Initial Product Scope

- Business income and expense tracking
- Financial obligations management
- Daily financial allocations
- Savings and reserve tracking
- Business financial dashboard
- Financial reporting

## Technology Stack

- Next.js
- React
- TypeScript
- Tailwind CSS
- PostgreSQL / Supabase (planned)
- Vitest

## Development Principles

1. Accuracy before intelligence.
2. Simplicity before complexity.
3. Financial calculations must be deterministic and testable.
4. Historical financial records must remain traceable.
5. Security and privacy must be considered from the beginning.

## Development Status

Internal shop pilot. The current web app supports:

- Recording sales, partial customer payments, expenses, and expense payments
- Daily, monthly, and annual summaries, with a configurable sales goal
- A Monday–Saturday default schedule and one-off open/closed day overrides
- Planning set-asides, separate from actual expenses and payments
- A saved light/dark theme preference
- WorkSphere, an on-device assistant that answers supported questions from the selected period's saved ledger records
- CSV export and JSON backup/restore

Records are stored in browser storage on the current device. There is no
sign-in, cloud sync, or automatic backup. Make regular JSON backups and keep
them somewhere safe. This local pilot is not a production multi-user or
cloud-backed accounting system.

WorkSphere uses deterministic, local calculations; it is not a connected
generative AI service. Ledger questions and records are not sent to an external
AI provider.

## Running Locally

Install dependencies:

```bash
npm install
```

Start the development server:

```bash
npm run dev
```

Open http://localhost:3000.

## Project Structure

- `app/` — Next.js application
- `lib/` — Financial calculations and business logic
- `tests/` — Automated tests
- `public/` — Static assets

---

FundFlox — Smarter money management for growing businesses.
