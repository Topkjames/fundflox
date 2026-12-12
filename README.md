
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
- PostgreSQL / Supabase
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
- A saved display menu with light/dark themes, three font sizes, and accent palettes
- WorkSphere, with local basic answers and an optional Gemini-powered conversational mode
- CSV export and JSON backup/restore

Records are stored in your signed-in Supabase account and can be accessed
across devices. Changes are saved on this device first and synchronized when
online. Keep regular JSON backups somewhere safe; a synced account is not a
replacement for backups.

Sign-in uses Google through Supabase Auth. Configure Google as an enabled
provider in Supabase, apply the migration in `supabase/migrations/`, and set
the OAuth callback URL to `https://<your-domain>/auth/callback`.

For local development, copy `.env.example` to `.env.local` and set
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or
`NEXT_PUBLIC_SUPABASE_ANON_KEY`), and
`NEXT_PUBLIC_SITE_URL`. Only the public anon/publishable key belongs in this
app; never expose a service-role key. Local device records are kept after
upload and can also be exported as a JSON backup.

When Supabase is not configured, `/app` remains usable in local-device mode.
Records are saved in browser storage and clearly marked as not cloud-synced.

WorkSphere's Basic answers use deterministic local calculations and stay on
the device. When Gemini mode is enabled, you are signed in, and the device is
online, WorkSphere sends your question, selected period/date, and a summary of
aggregates (sales, received payments, expenses, balances, set-asides, goal
progress, top expense categories, and sale count) to Google's Gemini service.
It does not send individual ledger records, customer names, or descriptions.
The first-use notice explains this, and you can turn Gemini mode off in Shop
setup at any time. Offline requests, provider errors, and ungrounded AI amounts
fall back to Basic answers.

To enable Gemini mode, set `GEMINI_API_KEY` and `GEMINI_MODEL` in the server's
environment (for local development, `.env.local`). The API key is server-only
and must never use a `NEXT_PUBLIC_` prefix. The model identifier is configured
through `GEMINI_MODEL`; there is no model default in the application.
WorkSphere limits each signed-in user to 10 requests per minute per running
server process.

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
