# Sensei Digital Cyber Cafe — business management ecosystem

A complete, production-oriented system for running a cyber cafe in Nairobi: a web
till and back office, an Android app for the owner and counter staff, and one
PostgreSQL database (Supabase) enforcing a single set of business rules.

Built for **Sensei Digital Cyber Cafe**. Currency **KES**, time zone
**Africa/Nairobi**, tax **disabled** (all tax amounts are zero by design), single
business with branch fields ready for later.

> **New here?** Start with [docs/README.md](./docs/README.md) — the documentation
> index. Day-to-day instructions for the shop are in
> [docs/OPERATIONS.md](./docs/OPERATIONS.md).

## What it does

| Area | Capability |
| --- | --- |
| **POS** | Barcode/search selling, split & partial payments, hold/resume, idempotent checkout, server-side price recomputation, cash change |
| **Payments** | M-Pesa Buy Goods STK Push (Daraja), cash, card, bank, customer credit; pending ≠ paid ≠ failed; reconciliation when a callback is missed |
| **Receipts** | 58 mm & 80 mm thermal, A4 PDF, QR/code verification page with no personal data, reprint tracking |
| **Inventory** | Append-only stock ledger, barcodes, low-stock alerts, stock counts, supplier purchases where stock rises only on goods receipt |
| **Services** | Cyber service catalogue, print pricing (pages × copies, colour/BW, duplex), job queue with status history and employee assignment |
| **People** | Customers with credit limits, employees, shifts, attendance, workstations and browsing sessions |
| **Money** | Cash sessions and variance, expenses with approval, double-entry accounting (debits = credits), assets and maintenance |
| **Reporting** | Dashboard from real data, sales/inventory/expenses/staff/profit/M-Pesa reports, PDF and Excel export, trial balance |
| **Alerts** | Owner push notifications via an outbox with retries, delivery logs and dedupe — only real business events, never fabricated |
| **Access** | Five roles, RLS on every table, owner-controlled role assignment, audited sensitive changes, no self-promotion |

## Stack

* **Web** — Next.js 15 (App Router), TypeScript, Tailwind, shadcn/ui, TanStack Query,
  React Hook Form + Zod, Recharts.
* **Android** — React Native + Expo SDK 54, Expo Router, SecureStore, Expo
  Notifications, EAS builds. Genuine native screens, not a WebView.
* **Backend** — Supabase: Postgres, Auth, Storage, RLS; 13 ordered migrations;
  business logic in transactional PL/pgSQL functions.

## Repository layout

```
apps/web        Next.js app + /api/v1
apps/mobile     Expo Android app
packages/shared Domain types, Zod schemas, permissions, formatting
packages/api-client  Typed client used by web and Android
supabase/       migrations/, seed.sql, tests/
scripts/        migration validator, database harness, demo seeder
docs/           architecture, deployment, database, operations, security, API, testing
```

## Quick start

```bash
npm install

cp .env.example .env.local     # add NEXT_PUBLIC_SUPABASE_URL + ANON_KEY
npm run dev                    # http://localhost:3000 (shows /setup until configured)

npm run typecheck              # all workspaces
npm run test:unit              # shared business-rule tests
npm run db:validate            # migrations + SQL contract suites
npm run db:test                # 61 database behaviour scenarios
npm run build                  # production build
```

Android:

```bash
cd apps/mobile
EXPO_PUBLIC_API_URL=http://<your-lan-ip>:3000 npx expo start --host lan
```

Full setup, including Supabase, Daraja and Play Store steps:
[docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md).

## Verification status

| Check | Result |
| --- | --- |
| `npm run typecheck` (web, shared, api-client, mobile) | clean |
| `npx next build` | succeeds — 31 pages, ~20 API groups |
| `npm run db:validate` | 15 migrations + 2 SQL contract suites pass |
| `npm run db:bundle` | Regenerates `supabase/schema.sql` (one-file browser setup) |
| `npm run test:bundle` | Proves that bundle sets up a bare Supabase project |
| `scripts\windows\setup-database.cmd` | Applies the schema from a Windows Command Prompt |
| `npm run test:windows` | Lints those batch files (comments, escaping, CRLF, labels) |
| `npm run db:test` | **61 scenarios pass** |
| `npm run test:unit` | **23 cases pass** |
| `npx expo export --platform android` | Android bundle builds (~5.8 MB Hermes) |

What is not claimed: no automated UI tests, and nothing has been run against a live
Daraja account or a physical Play Store install — those need the owner's credentials
and hardware. See [docs/TESTING.md](./docs/TESTING.md) for the honest limits.

## Configuration

Everything the app needs is an environment variable; `.env.example` documents each
one. Secrets (service-role key, Daraja credentials, cron secret) never reach the
browser or the phone — the Android app authenticates through
`POST /api/v1/auth/session` and receives only a user-scoped token.
