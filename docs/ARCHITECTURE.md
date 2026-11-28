# Architecture

```
apps/
  web/        Next.js 15 App Router — server components, /api/v1, all business rules
  mobile/     Expo SDK 54 React Native app — screens + API client only
packages/
  shared/     Domain types, Zod schemas, enums, formatting, permission catalogue
  api-client/ Typed fetch client used by web (client components) and Android
supabase/
  migrations/ 13 ordered SQL migrations (schema, functions, RLS, views)
  seed.sql    Reference data: units, categories, services, accounts, settings
scripts/      Migration validator, PGlite database harness, demo seeder
docs/         This documentation set
```

## Where things live

| Concern | Location | Notes |
| --- | --- | --- |
| Money rules, stock, sales | `supabase/migrations/*_functions.sql` | PL/pgSQL functions are the only writers of money and stock |
| Authorisation | `apps/web/src/lib/auth/` + RLS | API checks first, database enforces regardless |
| Permission catalogue | `packages/shared/src/constants/permissions.ts` | Single list for web UI, API and Android |
| API surface | `apps/web/src/app/api/v1/**` | Thin: validate → call Supabase/RPC → map response |
| Reports & exports | `apps/web/src/lib/reports/` | JSON, PDF (`@react-pdf`) and Excel (`exceljs`) |
| M-Pesa | `apps/web/src/lib/payments/` | Daraja client, STK push, callback, reconciliation |
| Push | `apps/web/src/lib/notifications/expo.ts` | Outbox → notifications → Expo, with retries |

## Request flow (web)

```
browser ──► middleware (session refresh, route guards)
        ──► RSC / route handler
              └─► requireSession()  → supabase client with the user's JWT
                                     → RLS decides row visibility
              └─► RPC (checkout_sale, record_stock_movement, …)
                                     → transactional, server-computed totals
```

## Request flow (Android)

```
Expo screen ──► @sensei/api-client ──► /api/v1/*  (Authorization: Bearer <token>)
                                   └─► same RPCs, same rules
```

The phone never connects to Postgres and never sees a privileged key. Its token is
minted by `POST /api/v1/auth/session`, kept in the Android Keystore, rotated by
`POST /api/v1/auth/session/refresh`, and revoked on sign-out.

## The rules that shape the code

1. **Never trust the client's numbers.** The POS previews a total; `checkout_sale`
   recomputes prices, discounts, stock and tax (always 0) and returns the truth.
2. **Pending ≠ revenue.** A payment row is only `successful` after the Daraja
   callback confirms it. Dashboards show unconfirmed M-Pesa in its own tile.
3. **Timeout ≠ failure.** A missing callback leaves the payment `pending` and the sale
   open for reconciliation — it never marks a customer's payment failed.
4. **Stock changes only through the ledger.** `stock_movements` is append-only;
   `products.stock_quantity` is derived by trigger. Goods increase stock only when a
   purchase is *received*.
5. **Double entry or nothing.** Every financial event posts a journal entry; the
   trial balance is asserted to be zero by the database harness.
6. **One database.** Web and Android share tables, functions, RLS and settings.

## Offline behaviour

Deliberate and limited: the Android app caches the signed-in profile and 30 s of
query data so it opens and shows the last figures on a flaky link. Any write requires
the server; when it fails, the UI says so and does not invent success. The till is
expected to run on the shop's wired/wifi machine, not on mobile data.
