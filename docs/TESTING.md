# Testing and verification

Nothing in this repository is claimed to work because it looks finished. This page
records how each layer is actually checked.

## Commands

```bash
npm run typecheck          # tsc across web, shared, api-client, mobile
npm run test:unit          # vitest: shared business rules and formatting
npm run db:validate        # migration order + syntax + obvious hazards
npm run db:test            # boots Postgres (PGlite), applies migrations + seed, runs scenarios
npm run build              # next build (server components, route table, bundle)
```

## What `npm run db:test` exercises

The harness applies a Supabase-compatible bootstrap (auth/anon roles, `auth` schema
shim) plus all 15 migrations and the seed, then drives real function calls as
different users.

| Area | Scenarios |
| --- | --- |
| Discounts and pricing | Server recomputes line prices; discounts clamp to role ceilings |
| Stock | Ledger entries, insufficient-stock refusal, reservation/release, adjust-to-count, valuation |
| Sales | Checkout is idempotent, split payments, partial payment → `partial`, credit sales, cancel restocks, expiry releases stock |
| Receipts | Receipt numbers are sequential per business day, verification codes unique, reprint counters |
| Payments | Pending M-Pesa never becomes revenue; confirmation is idempotent; callback replay is deduped; timing-out STK leaves the payment pending |
| Refunds | Partial refund restocks and posts; cannot exceed paid amount; cashier refused |
| Services | Print charge = pages × copies at colour/BW rate; job history recorded |
| Scheduled work | Expiring a stale sale releases its stock once, the daily summary queues once per day, and a missed run leaves work pending rather than lost |
| Broken sign-ups | A missing profile is backfilled from `auth.users` without granting privilege, and `bootstrap_owner` repairs a missing profile instead of refusing |
| Accounting | Sale posts revenue + COGS exactly once; trial balance zero-sum; unbalanced journal refused |
| Expenses | Approval posts a balanced journal; cashier cannot read the ledger |
| Notifications | Outbox rows exist only from real events, owner-only fan-out, duplicate processing harmless, per-user isolation, invalid token deactivated, quiet hours honoured |
| Reporting | Daily summary counts completed sales only; dashboard metrics come from records |
| Security | `security_audit_summary` all zeroes; employees see only their jobs; anonymous access denied; profile self-update cannot change role/status; owner cannot be suspended |

Current result: **61 tests passing**.

## Web verification

* `npx tsc --noEmit -p apps/web/tsconfig.json` → clean.
* `npx next build apps/web` → all routes compile and are listed (app router pages,
  ~20 `api/v1` groups, `verify/[code]`, `sales/[id]/receipt.pdf`, `setup`,
  `manifest.webmanifest`, `robots.txt`).
* Live dev-server smoke test (no Supabase configured): `/login`, `/setup`,
  `/manifest.webmanifest`, `/robots.txt`, `/verify/<code>` and `/icons/*` return 200;
  `/dashboard` redirects to `/setup`; `POST /api/v1/auth/session` answers
  `503 not_configured`; `GET /api/v1/verify/<code>` answers `503 not_configured`
  instead of a generic 500.
* Manual smoke test steps are listed in
  [DEPLOYMENT.md](./DEPLOYMENT.md#6-post-deploy-smoke-test).

## Android verification

* `npm run typecheck --workspace @sensei/mobile` → clean (Expo SDK 54 types).
* `npx expo export --platform android` → Metro bundles the app successfully
  (Hermes bytecode, ~5.8 MB) including `@sensei/shared` and `@sensei/api-client`
  from the monorepo.

  This proves every screen and import resolves; it does not prove pixel layout on a
  physical device. Install a preview APK (`eas build --profile preview`) and walk the
  smoke-test list before handing phones to staff.

## Known limits (stated plainly)

* The PGlite harness is a faithful but not identical environment: it lacks
  `pgcrypto`, storage, and real Supabase auth. Functions are written to depend only on
  `gen_random_uuid()` and the shimmed roles.
* No automated UI tests (Playwright/Detox) are included. The web and mobile flows were
  verified by typecheck, build, and manual walks; UI regression tests would be the
  next investment.
* M-Pesa sandbox behaviour is verified through the callback contract, not against a
  live Daraja account (which requires the owner's credentials).
* Expo push delivery is verified at the API level (token registration, delivery
  logging, invalid-token deactivation); confirming a notification lights up a real
  phone requires an EAS project id and a device.
