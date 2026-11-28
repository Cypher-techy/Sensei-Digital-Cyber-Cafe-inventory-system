# Security model

## Roles and permissions

`owner`, `admin`, `manager`, `cashier`, `employee` — with a single rank order used by
`has_min_role()` in the database and `ROLE_PERMISSIONS` in
`packages/shared/src/constants/permissions.ts`.

| Capability | owner | admin | manager | cashier | employee |
| --- | --- | --- | --- | --- | --- |
| Sell / take payment | ✓ | ✓ | ✓ | ✓ | — |
| Refund, cancel sale | ✓ | ✓ | ✓ | — | — |
| Stock in/out, adjust | ✓ | ✓ | ✓ | — | — |
| Approve expenses | ✓ | ✓ | ✓ | — | — |
| See ledger / P&L | ✓ | ✓ | ✓ | — | — |
| Reconcile payments | ✓ | ✓ | ✓ | — | — |
| Manage staff records | ✓ | ✓ | ✓ | — | — |
| Create users, change roles | ✓ | ✓ | — | — | — |
| Audit log, settings write | ✓ | ✓ | settings only | — | — |
| Assigned job only | — | — | — | — | ✓ |

Enforcement happens twice on purpose:

1. **API** — `requireSession([...roles])` / `requirePermission()` rejects early with a
   clean `403`.
2. **Database** — RLS policies and `require_role()` inside functions. A compromised
   API route still cannot exceed the caller's role.

## Non-negotiable rules (and where they are enforced)

| Rule | Implementation |
| --- | --- |
| Registration defaults to `employee` | `handle_new_auth_user()` trigger |
| Only the owner assigns roles | `set_profile_role()` + RLS on `profiles` update |
| Nobody changes their own role or status | `guard_profile_changes()` trigger |
| Owner account cannot be suspended/deactivated | `set_profile_status()` guard + DB test |
| Every sensitive change is audited | `audit_logs` written by triggers and `set_profile_role`, `set_profile_status`, sale cancel, refunds, settings |
| Employees see only their own jobs | RLS on `service_jobs`/`job_status_history` |
| Receipts are immutable | RLS: select-only for staff; inserts only via functions |
| Journal entries are immutable | `prevent_mutation` trigger; corrections are reversals |
| Stock changes only via ledger | `apply_stock_movement()` is the sole writer of `stock_quantity` |
| Prices are never trusted from the client | `checkout_sale()` recomputes from `products` |

## Secrets

* The **service-role key** is used only in server code (`lib/supabase/server.ts`,
  cron routes, the public receipt verify endpoint, the Daraja callback). It is never
  imported by a client component, never bundled into the Android app, and never
  exposed through `NEXT_PUBLIC_*`.
* **Daraja credentials** live in Vercel environment variables. The Android app only
  learns `mpesa_configured: boolean` from `/api/v1/me`.
* **Android tokens** are held in the Keystore (`expo-secure-store`), rotated before
  expiry, and revoked on sign-out via `DELETE /api/v1/auth/session`.
* `.env*` files, keystores and `google-service-account.json` are git-ignored.

## Public endpoints

| Endpoint | Exposure | Controls |
| --- | --- | --- |
| `/api/v1/auth/session` | sign-in | 5 requests/min/IP; generic 401 message; no role disclosure |
| `/api/v1/auth/session/refresh` | token rotation | 30/min/IP; refuses suspended accounts |
| `/api/v1/payments/callback` | Daraja | shared secret token, 120/min/IP, idempotent callback storage |
| `/api/v1/verify/{code}` | receipt check | 60/min/IP, returns receipt + totals only — no customer identity |
| `/api/cron/*` | scheduler | `CRON_SECRET` bearer or owner session |

## Content and transport hardening

`vercel.json` sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
`Referrer-Policy: strict-origin-when-cross-origin`,
`Permissions-Policy: camera=(), microphone=(), geolocation=()`, and forces
`Cache-Control: no-store` on `/api/*`.

## What the system deliberately refuses to do

* Take a "successful" M-Pesa payment without a Daraja confirmation.
* Post a financial transaction whose debits do not equal its credits.
* Let a cashier refund, void, or discount beyond the configured manager ceiling.
* Show revenue that includes pending payments.
* Display another user's notifications or another employee's jobs.
* Accept a client-supplied unit price as final.

## Reporting a problem

If a phone is lost: owner → **Users** → set that profile to `suspended`. The next API
call from that device gets `403 account_inactive`, and refresh is refused, so the
token is useless even before it expires.
