# Database

One PostgreSQL database (Supabase) serves the web app and the Android app. Money is
`NUMERIC(12,2)`; timestamps are `timestamptz` stored in UTC and rendered in
Africa/Nairobi; primary keys are UUIDs (`gen_random_uuid()`).

## Migration order

Apply **in this exact order** (`npm run db:validate` checks it):

| # | File | Contents |
| --- | --- | --- |
| 1 | `202611280001_core_foundation.sql` | Extensions, enums, settings, profiles, audit, document counters |
| 2 | `202611280002_inventory_and_suppliers.sql` | Categories, units, products, barcodes, stock ledger, suppliers, purchasing |
| 3 | `202611280003_sales_and_payments.sql` | Customers, sales, sale items, payments, attempts, callbacks, refunds, receipts, cash |
| 4 | `202611280004_services_and_operations.sql` | Services, jobs, history, employees, shifts, attendance, workstations |
| 5 | `202611280005_finance_and_assets.sql` | Chart of accounts, journals, ledger, expenses, assets, maintenance |
| 6 | `202611280006_notifications_and_security.sql` | Device tokens, notification events/inbox/preferences/delivery logs |
| 7 | `202611280007_inventory_functions.sql` | Ledger application, stock in/out, counts, goods receipt, valuation |
| 8 | `202611280008_checkout_functions.sql` | `checkout_sale`, `finalize_sale`, receipts, cancel, expiry |
| 9 | `202611280009_payment_functions.sql` | Payment confirmation, STK registration, callback processing, refunds |
| 10 | `202611280010_accounting_functions.sql` | Double-entry posting, cash sessions, trial balance verification |
| 11 | `202611280011_rls_completion.sql` | Role functions and row level security for every table |
| 12 | `202611280012_notification_functions.sql` | Recipients, quiet hours, delivery logging, worker functions |
| 13 | `202611280013_reporting_views.sql` | Reporting and dashboard functions |
| 14 | `202611280014_payment_reference_relaxation.sql` | Payments that received no money may close without a provider reference |
| 15 | `202611280015_profile_backfill.sql` | Backfills missing profiles from `auth.users`; `bootstrap_owner` repairs instead of refusing |

`supabase/seed.sql` then inserts reference data: units, product categories, the cyber
service catalogue (printing, typing, scanning, laminating, binding, browsing, etc.),
the chart of accounts, business settings, walk-in customer and the owner bootstrap.

## Core tables (52)

* **Settings / identity** — `business_settings`, `system_settings`, `profiles`, `audit_logs`, `document_counters`
* **Catalogue / inventory** — `categories`, `units`, `products`, `product_barcodes`, `stock_movements`, `stock_counts`, `stock_count_items`
* **Purchasing** — `suppliers`, `purchase_orders`, `purchase_order_items`, `goods_receipts`, `goods_receipt_items`, `supplier_payments`
* **Sales** — `customers`, `sales`, `sale_items`, `payments`, `payment_attempts`, `payment_callbacks`, `payment_allocations`, `refunds`, `refund_items`, `receipts`, `receipt_prints`
* **Cash** — `cash_sessions`, `cash_movements`
* **Operations** — `services`, `employees`, `service_jobs`, `service_job_items`, `job_status_history`, `shifts`, `attendance`, `workstations`, `workstation_sessions`
* **Finance** — `accounts`, `journal_entries`, `ledger_entries`, `expense_categories`, `expenses`, `assets`, `maintenance_records`
* **Notifications** — `device_tokens`, `notification_events`, `notifications`, `notification_preferences`, `notification_delivery_logs`

## Functions that own the rules

| Group | Functions |
| --- | --- |
| Stock | `apply_stock_movement`, `stock_in`, `stock_out`, `adjust_stock_to`, `reserve_stock`, `release_stock_reservation`, `post_goods_receipt`, `inventory_valuation` |
| Sales | `checkout_sale`, `resolve_sale_line`, `finalize_sale`, `cancel_sale`, `expire_stale_sales`, `create_sale_receipt` |
| Payments | `confirm_payment`, `register_mpesa_stk_request`, `process_mpesa_callback`, `reconcile_payment_attempt`, `process_refund` |
| Accounting | `post_journal_entry` (enforces debits = credits), `post_sale_journal`, `post_refund_journal`, `post_expense_journal`, `verify_ledger_balance`, `close_cash_session` |
| Notifications | `process_pending_notifications`, `process_notification_event`, `notification_should_deliver`, `record_push_delivery` |
| Reporting | `dashboard_metrics`, `report_sales_summary`, `report_product_performance`, `report_mpesa_reconciliation`, … |

Guarantees baked into the schema:

* `stock_movements` is append-only (`prevent_mutation` trigger), and
  `apply_stock_movement` is the only writer of `products.stock_quantity`.
* `journal_entries` are immutable once posted; corrections are reversals.
* `receipts` are read-only through RLS; only functions may insert.
* `payments` transitions are guarded: `pending → successful|failed`, never backwards.
* `profiles` self-updates cannot touch `role` or `status` (`guard_profile_changes`).
