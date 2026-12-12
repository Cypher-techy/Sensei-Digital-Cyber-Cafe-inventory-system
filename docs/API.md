# API reference — `/api/v1`

Every response uses one envelope.

```jsonc
// success
{ "data": { … } }

// failure
{ "error": { "code": "forbidden", "message": "…", "details": null, "request_id": "uuid" } }
```

* `Cache-Control: no-store` on everything.
* Auth: either the Supabase session cookie (web) or `Authorization: Bearer <token>`
  (Android). Both resolve through RLS — a token never grants more than the user's role.
* Errors are `400 validation_error`, `401 unauthenticated`, `403 forbidden` /
  `account_inactive`, `404 not_found`, `409 conflict`, `429 rate_limited`,
  `500 internal_error`, `503 not_configured`.

## Session and profile

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/me` | Profile, effective permissions, `mpesa_configured` |
| PATCH | `/me` | Update own name/phone (never role/status) |
| POST | `/auth/session` | Android sign-in: email + password → tokens + profile (5/min/IP) |
| POST | `/auth/session/refresh` | Rotate an Android token; refuses suspended accounts |
| DELETE | `/auth/session` | Revoke the caller's refresh token |
| GET | `/settings` | Business settings |
| PATCH | `/settings` | Update settings (owner/admin/manager) |

## Dashboard and reports

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/dashboard?from&to` | KPIs, trend, payment mix, top sellers, recent activity |
| GET | `/reports?report=&from=&to=&format=json\|pdf\|excel` | Sales, inventory, expenses, staff, profit, tax-free summaries |

## Catalogue and inventory

| Method | Path | Purpose |
| --- | --- | --- |
| GET/POST | `/products` | List (search, stock status, sort, pagination) / create |
| GET/PATCH | `/products/{id}` | Read / update |
| GET | `/products/lookup?barcode=` | Barcode → product (POS scanner) |
| GET/POST | `/categories` | Category list / create |
| GET | `/units` | Units of measure |
| POST | `/inventory/stock-in` | Receive stock (ledger entry) |
| POST | `/inventory/stock-out` | Write off / damage (reason required) |
| POST | `/inventory/adjust` | Physical count → adjustment |
| GET | `/inventory/movements` | Movement ledger, filterable by product/type/date |

## Sales and payments

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/sales` | Paginated sales (`status=held` for the hold list) |
| GET | `/sales/{id}` | Sale, items, payments, receipt |
| GET | `/sales/{id}/receipt.pdf` | A4 PDF receipt (server-rendered, QR/verify code, reprint count) |
| POST | `/sales/checkout` | Idempotent checkout; server recomputes all money |
| POST | `/sales/{id}/cancel` | Cancel with a reason; restocks; notifies owner |
| POST | `/refunds` | Refund (manager+), linked to the original sale |
| POST | `/payments/initiate` | M-Pesa STK push for a pending payment |
| GET | `/payments/status` | Authoritative state; `settled` false while pending |
| POST | `/payments/reconcile` | Active Daraja query when a callback was missed |
| GET | `/payments` | Payment list for reconciliation |
| GET/POST | `/payments/callback` | Daraja callback (public, secret-token protected, rate limited) |

## Services and operations

| Method | Path | Purpose |
| --- | --- | --- |
| GET/POST | `/services` | Service catalogue |
| PATCH | `/services/{id}` | Update pricing/print options |
| GET/POST | `/jobs` | Job queue (`status=active` for open work) |
| GET | `/jobs/{id}` | Job plus status history |
| POST | `/jobs/{id}/status` | Advance status (history recorded) |
| POST | `/jobs/{id}/assign` | Assign to an employee |
| GET | `/workstations` | Machines and any live session |
| POST | `/workstations/sessions/start` / `…/end` | Browsing session |

## Customers, suppliers, purchasing

| Method | Path | Purpose |
| --- | --- | --- |
| GET/POST | `/customers` | Search / create |
| GET/PATCH | `/customers/{id}` | Detail with sales and jobs |
| GET/POST | `/suppliers` · PATCH `/suppliers/{id}` | Supplier records |
| GET/POST | `/purchases` | Purchase orders |
| POST | `/purchases/receive` | Goods receipt — the only path that increases stock |

## Finance, staff, admin

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/expenses/categories` | Expense categories |
| GET/POST | `/expenses` | List / record |
| POST | `/expenses/{id}/review` | Approve or reject (manager+) |
| GET/POST | `/employees` | Staff records |
| GET/POST | `/assets` | Assets register and maintenance |
| GET | `/cash` · POST `/cash/close` | Cash sessions and closing |
| GET | `/users` · POST `/users/invite` | Staff accounts |
| POST | `/users/role` · `/users/status` | Owner-controlled, audited, reason required |
| GET | `/audit-logs` | Filterable audit trail |

## Notifications

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/notifications/register-device` | Register an Expo push token |
| POST | `/notifications/unregister-device` | Deactivate a token |
| GET | `/notifications` | Inbox with unread count |
| POST | `/notifications/read` | Mark some/all read |
| GET/PATCH | `/notifications/preferences` | Per-category channels and quiet hours |

## Public / cron

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/verify/{code}` | Public receipt verification (no personal data) |
| GET | `/api/cron/notifications` | Outbox worker (CRON_SECRET or owner) |
| GET | `/api/cron/maintenance` | Expire stale held sales, drain outbox, queue the daily summary |

Rate limits (in-process): sign-in 5/min/IP, refresh 30/min/IP, callback 120/min/IP,
public verify 60/min/IP.
