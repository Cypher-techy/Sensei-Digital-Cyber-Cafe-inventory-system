-- =============================================================================
-- 202611280003_sales_and_payments.sql
-- -----------------------------------------------------------------------------
-- Customers, sales, payment records, M-Pesa (Daraja Buy Goods STK Push)
-- payment attempts, callbacks, refunds, receipts and cash sessions.
--
-- Critical separations encoded in the schema:
--   * sales.status      = commercial lifecycle of the sale
--   * sales.payment_status = derived financial position of the sale
--   * payments.status   = lifecycle of an individual payment
--   * payment_attempts  = an STK Push request; a sent request is NEVER revenue
--   * Only 'successful' payments count as received money anywhere in reporting.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enumerated types
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'payment_method' and n.nspname = 'public') then
    create type public.payment_method as enum ('cash', 'mpesa', 'card', 'bank_transfer', 'customer_credit');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'payment_status' and n.nspname = 'public') then
    create type public.payment_status as enum ('pending', 'successful', 'failed', 'cancelled', 'reversed', 'refunded');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'sale_status' and n.nspname = 'public') then
    create type public.sale_status as enum ('held', 'pending_payment', 'completed', 'cancelled', 'refunded', 'partially_refunded');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'sale_payment_status' and n.nspname = 'public') then
    create type public.sale_payment_status as enum ('unpaid', 'partial', 'paid', 'refunded');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'sale_item_kind' and n.nspname = 'public') then
    create type public.sale_item_kind as enum ('product', 'service');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'payment_attempt_status' and n.nspname = 'public') then
    create type public.payment_attempt_status as enum (
      'created', 'requesting', 'requested', 'awaiting_confirmation',
      'confirmed', 'failed', 'cancelled', 'timed_out', 'reversed'
    );
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'cash_session_status' and n.nspname = 'public') then
    create type public.cash_session_status as enum ('open', 'closed', 'reconciled');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'cash_movement_type' and n.nspname = 'public') then
    create type public.cash_movement_type as enum (
      'opening_float', 'sale_cash_in', 'refund_cash_out', 'expense_cash_out',
      'cash_drop', 'cash_in', 'cash_out', 'closing_count'
    );
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Customers
-- -----------------------------------------------------------------------------
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  customer_code text not null,
  full_name text,
  phone text,
  email text,
  address text,
  company_name text,
  kra_pin text,
  date_of_birth date,
  loyalty_points numeric(12,2) not null default 0 check (loyalty_points >= 0),
  discount_percent numeric(6,3) not null default 0 check (discount_percent >= 0 and discount_percent <= 100),
  credit_limit numeric(12,2) not null default 0 check (credit_limit >= 0),
  outstanding_balance numeric(12,2) not null default 0 check (outstanding_balance >= 0),
  credit_enabled boolean not null default false,
  is_walk_in boolean not null default false,
  is_active boolean not null default true,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customers_identity check (
    is_walk_in
    or (full_name is not null and char_length(trim(full_name)) > 0)
    or phone is not null
  )
);

create unique index if not exists uq_customers_code on public.customers (lower(customer_code));
create index if not exists idx_customers_phone on public.customers (phone);
create index if not exists idx_customers_name on public.customers (lower(full_name));
create unique index if not exists uq_customers_walk_in on public.customers (is_walk_in) where is_walk_in;

drop trigger if exists trg_customers_updated_at on public.customers;
create trigger trg_customers_updated_at
  before update on public.customers
  for each row execute function public.set_updated_at();

-- The permanent walk-in customer used for anonymous counter sales.
insert into public.customers (customer_code, full_name, is_walk_in, credit_enabled)
values ('WALK-IN', 'Walk-in Customer', true, false)
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- 3. Sales
-- -----------------------------------------------------------------------------
create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  sale_number text not null,
  customer_id uuid not null references public.customers (id) on delete restrict,
  cashier_id uuid,
  workstation_session_id uuid,
  status public.sale_status not null default 'pending_payment',
  payment_status public.sale_payment_status not null default 'unpaid',
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  discount_total numeric(12,2) not null default 0 check (discount_total >= 0),
  tax_total numeric(12,2) not null default 0 check (tax_total = 0),
  total numeric(12,2) not null default 0 check (total >= 0),
  amount_paid numeric(12,2) not null default 0 check (amount_paid >= 0),
  amount_due numeric(12,2) not null default 0 check (amount_due >= 0),
  change_given numeric(12,2) not null default 0 check (change_given >= 0),
  credit_amount numeric(12,2) not null default 0 check (credit_amount >= 0),
  cost_total numeric(12,2) not null default 0 check (cost_total >= 0),
  gross_profit numeric(12,2) not null default 0,
  item_count numeric(14,3) not null default 0,
  notes text,
  hold_label text,
  idempotency_key text,
  discount_approved_by uuid,
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  completed_at timestamptz,
  expires_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sales_numbers_consistent check (
    public.round_money(subtotal - discount_total) = public.round_money(total)
  )
);

create unique index if not exists uq_sales_number on public.sales (sale_number);
create unique index if not exists uq_sales_idempotency
  on public.sales (idempotency_key) where idempotency_key is not null;
create index if not exists idx_sales_created on public.sales (created_at desc);
create index if not exists idx_sales_customer on public.sales (customer_id, created_at desc);
create index if not exists idx_sales_cashier on public.sales (cashier_id, created_at desc);
create index if not exists idx_sales_status on public.sales (status);
create index if not exists idx_sales_pending_expiry on public.sales (expires_at)
  where status in ('held', 'pending_payment');

drop trigger if exists trg_sales_updated_at on public.sales;
create trigger trg_sales_updated_at
  before update on public.sales
  for each row execute function public.set_updated_at();

comment on table public.sales is
  'Commercial sales record. status tracks the sale lifecycle; payment_status tracks '
  'money received. Completed sales are never deleted — corrections use refunds/reversals.';

-- -----------------------------------------------------------------------------
-- 4. Sale items (price and description snapshots)
-- -----------------------------------------------------------------------------
create table if not exists public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales (id) on delete cascade,
  item_kind public.sale_item_kind not null,
  product_id uuid references public.products (id) on delete restrict,
  service_id uuid,
  service_job_id uuid,
  description text not null,
  sku text,
  quantity numeric(14,3) not null check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  unit_cost numeric(12,2) not null default 0 check (unit_cost >= 0),
  discount_amount numeric(12,2) not null default 0 check (discount_amount >= 0),
  line_total numeric(12,2) not null check (line_total >= 0),
  line_cost numeric(12,2) not null default 0,
  line_profit numeric(12,2) not null default 0,
  notes text,
  created_at timestamptz not null default now(),
  constraint sale_items_reference check (
    (item_kind = 'product' and product_id is not null)
    or (item_kind = 'service')
  ),
  constraint sale_items_line_math check (
    public.round_money(quantity * unit_price - discount_amount) = public.round_money(line_total)
  )
);

create index if not exists idx_sale_items_sale on public.sale_items (sale_id);
create index if not exists idx_sale_items_product on public.sale_items (product_id);
create index if not exists idx_sale_items_service on public.sale_items (service_id);

comment on table public.sale_items is
  'Immutable line snapshots: description, sku, unit price and unit cost are copied at '
  'sale time so later catalogue edits never rewrite history.';

-- -----------------------------------------------------------------------------
-- 5. Payments
-- -----------------------------------------------------------------------------
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  payment_number text not null,
  sale_id uuid not null references public.sales (id) on delete restrict,
  method public.payment_method not null,
  status public.payment_status not null default 'pending',
  amount numeric(12,2) not null check (amount > 0),
  currency text not null default 'KES' check (currency = 'KES'),
  reference text,
  provider_reference text,
  amount_received numeric(12,2) not null default 0 check (amount_received >= 0),
  change_given numeric(12,2) not null default 0 check (change_given >= 0),
  payer_phone text,
  recorded_by uuid,
  confirmed_by uuid,
  confirmed_at timestamptz,
  failure_reason text,
  refunded_amount numeric(12,2) not null default 0 check (refunded_amount >= 0),
  idempotency_key text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payments_method_reference check (
    method in ('cash', 'customer_credit')
    or (reference is not null or provider_reference is not null)
    or status = 'pending'
  )
);

create unique index if not exists uq_payments_number on public.payments (payment_number);
create unique index if not exists uq_payments_idempotency
  on public.payments (idempotency_key) where idempotency_key is not null;
create index if not exists idx_payments_sale on public.payments (sale_id);
create index if not exists idx_payments_status on public.payments (status, created_at desc);
create index if not exists idx_payments_method on public.payments (method, status);
create index if not exists idx_payments_provider_ref on public.payments (provider_reference)
  where provider_reference is not null;

drop trigger if exists trg_payments_updated_at on public.payments;
create trigger trg_payments_updated_at
  before update on public.payments
  for each row execute function public.set_updated_at();

comment on table public.payments is
  'One row per payment instrument application. Split payment creates several rows. '
  'Only status = successful contributes to revenue.';

-- -----------------------------------------------------------------------------
-- 6. Payment attempts (Daraja STK Push lifecycle)
-- -----------------------------------------------------------------------------
create table if not exists public.payment_attempts (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments (id) on delete cascade,
  sale_id uuid not null references public.sales (id) on delete cascade,
  attempt_number integer not null default 1,
  provider text not null default 'mpesa' check (provider in ('mpesa', 'card', 'bank_transfer')),
  status public.payment_attempt_status not null default 'created',
  phone_number text,
  amount numeric(12,2) not null check (amount > 0),
  -- Daraja correlation identifiers
  merchant_request_id text,
  checkout_request_id text,
  response_code text,
  response_description text,
  -- Provider confirmation
  mpesa_receipt_number text,
  transaction_date timestamptz,
  result_code integer,
  result_description text,
  callback_received_at timestamptz,
  confirmed_at timestamptz,
  expires_at timestamptz,
  last_queried_at timestamptz,
  query_count integer not null default 0,
  raw_request jsonb,
  raw_response jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_attempts_mpesa_ids check (
    provider <> 'mpesa' or status in ('created', 'requesting')
    or (merchant_request_id is not null and checkout_request_id is not null)
    or status in ('failed', 'cancelled', 'timed_out')
  )
);

create unique index if not exists uq_payment_attempts_checkout
  on public.payment_attempts (checkout_request_id) where checkout_request_id is not null;
create unique index if not exists uq_payment_attempts_merchant
  on public.payment_attempts (merchant_request_id) where merchant_request_id is not null;
create unique index if not exists uq_payment_attempts_receipt
  on public.payment_attempts (mpesa_receipt_number) where mpesa_receipt_number is not null;
create unique index if not exists uq_payment_attempts_number
  on public.payment_attempts (payment_id, attempt_number);
create index if not exists idx_payment_attempts_payment on public.payment_attempts (payment_id);
create index if not exists idx_payment_attempts_status on public.payment_attempts (status, created_at desc);
create index if not exists idx_payment_attempts_phone on public.payment_attempts (phone_number);

drop trigger if exists trg_payment_attempts_updated_at on public.payment_attempts;
create trigger trg_payment_attempts_updated_at
  before update on public.payment_attempts
  for each row execute function public.set_updated_at();

comment on table public.payment_attempts is
  'An STK Push request and its outcome. A successfully SENT request is not a payment: '
  'only a verified Safaricom callback (or reconciliation query) may move it to confirmed.';

-- -----------------------------------------------------------------------------
-- 7. Raw payment callbacks (idempotent ingestion)
-- -----------------------------------------------------------------------------
create table if not exists public.payment_callbacks (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'mpesa',
  event_type text not null default 'stk_callback',
  checkout_request_id text,
  merchant_request_id text,
  result_code integer,
  payload jsonb not null,
  signature_valid boolean,
  source_ip inet,
  processing_status text not null default 'received'
    check (processing_status in ('received', 'processed', 'duplicate', 'ignored', 'error')),
  processing_error text,
  payment_attempt_id uuid references public.payment_attempts (id) on delete set null,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);

-- A given Daraja callback (checkout request + result) must only ever be applied once.
create unique index if not exists uq_payment_callbacks_event
  on public.payment_callbacks (provider, event_type, checkout_request_id, result_code)
  where checkout_request_id is not null;
create index if not exists idx_payment_callbacks_created on public.payment_callbacks (created_at desc);

-- Raw provider payloads are evidence: the row is inserted once and after that only
-- the processing columns may change. Rows are never deleted, so a disputed M-Pesa
-- payment can still be explained months later.
create or replace function public.guard_payment_callback()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'payment_callbacks rows are never deleted'
      using errcode = 'restrict_violation';
  end if;

  if new.payload is distinct from old.payload
     or new.checkout_request_id is distinct from old.checkout_request_id
     or new.merchant_request_id is distinct from old.merchant_request_id
     or new.provider <> old.provider
     or new.created_at <> old.created_at then
    raise exception 'payment_callbacks evidence fields are immutable (id %)', old.id
      using errcode = 'restrict_violation';
  end if;

  return new;
end
$$;

drop trigger if exists trg_payment_callbacks_guard on public.payment_callbacks;
create trigger trg_payment_callbacks_guard
  before update or delete on public.payment_callbacks
  for each row execute function public.guard_payment_callback();

create index if not exists idx_payment_callbacks_status on public.payment_callbacks (processing_status);

comment on table public.payment_callbacks is
  'Immutable record of every provider callback received, including duplicates, for '
  'audit and replay. Duplicate detection uses a unique index, not application logic.';

-- -----------------------------------------------------------------------------
-- 8. Payment allocations (payment -> sale / credit settlement)
-- -----------------------------------------------------------------------------
create table if not exists public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments (id) on delete cascade,
  sale_id uuid not null references public.sales (id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  allocated_at timestamptz not null default now(),
  allocated_by uuid,
  unique (payment_id, sale_id)
);

create index if not exists idx_payment_allocations_sale on public.payment_allocations (sale_id);
create index if not exists idx_payment_allocations_payment on public.payment_allocations (payment_id);

-- -----------------------------------------------------------------------------
-- 9. Refunds
-- -----------------------------------------------------------------------------
create table if not exists public.refunds (
  id uuid primary key default gen_random_uuid(),
  refund_number text not null,
  sale_id uuid not null references public.sales (id) on delete restrict,
  payment_id uuid references public.payments (id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  method public.payment_method not null,
  reason text not null,
  status public.payment_status not null default 'pending',
  restock_items boolean not null default true,
  reference text,
  provider_reference text,
  requested_by uuid,
  approved_by uuid,
  approved_at timestamptz,
  processed_by uuid,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_refunds_number on public.refunds (refund_number);
create index if not exists idx_refunds_sale on public.refunds (sale_id);
create index if not exists idx_refunds_status on public.refunds (status, created_at desc);

drop trigger if exists trg_refunds_updated_at on public.refunds;
create trigger trg_refunds_updated_at
  before update on public.refunds
  for each row execute function public.set_updated_at();

create table if not exists public.refund_items (
  id uuid primary key default gen_random_uuid(),
  refund_id uuid not null references public.refunds (id) on delete cascade,
  sale_item_id uuid not null references public.sale_items (id) on delete restrict,
  quantity numeric(14,3) not null check (quantity > 0),
  amount numeric(12,2) not null check (amount >= 0),
  restocked boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_refund_items_refund on public.refund_items (refund_id);

-- -----------------------------------------------------------------------------
-- 10. Receipts
-- -----------------------------------------------------------------------------
create table if not exists public.receipts (
  id uuid primary key default gen_random_uuid(),
  receipt_number text not null,
  sale_id uuid not null references public.sales (id) on delete restrict,
  format text not null default 'thermal_80' check (format in ('thermal_58', 'thermal_80', 'pdf_a4')),
  verification_code text not null,
  snapshot jsonb not null default '{}'::jsonb,
  printed_count integer not null default 0 check (printed_count >= 0),
  last_printed_at timestamptz,
  last_printed_by uuid,
  emailed_to text,
  created_by uuid,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_receipts_number on public.receipts (receipt_number);
create unique index if not exists uq_receipts_verification on public.receipts (verification_code);
create index if not exists idx_receipts_sale on public.receipts (sale_id);

create table if not exists public.receipt_prints (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.receipts (id) on delete cascade,
  format text not null,
  printed_by uuid,
  reprint boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_receipt_prints_receipt on public.receipt_prints (receipt_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 11. Cash sessions and movements
-- -----------------------------------------------------------------------------
create table if not exists public.cash_sessions (
  id uuid primary key default gen_random_uuid(),
  session_number text not null,
  cashier_id uuid not null,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  status public.cash_session_status not null default 'open',
  opening_float numeric(12,2) not null default 0 check (opening_float >= 0),
  expected_cash numeric(12,2) not null default 0,
  counted_cash numeric(12,2),
  variance numeric(12,2),
  total_cash_sales numeric(12,2) not null default 0,
  total_mpesa numeric(12,2) not null default 0,
  total_card numeric(12,2) not null default 0,
  total_bank numeric(12,2) not null default 0,
  total_refunds numeric(12,2) not null default 0,
  total_expenses numeric(12,2) not null default 0,
  notes text,
  reconciled_by uuid,
  reconciled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_cash_sessions_number on public.cash_sessions (session_number);
create unique index if not exists uq_cash_sessions_open_cashier
  on public.cash_sessions (cashier_id) where status = 'open';
create index if not exists idx_cash_sessions_cashier on public.cash_sessions (cashier_id, opened_at desc);

drop trigger if exists trg_cash_sessions_updated_at on public.cash_sessions;
create trigger trg_cash_sessions_updated_at
  before update on public.cash_sessions
  for each row execute function public.set_updated_at();

create table if not exists public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  cash_session_id uuid not null references public.cash_sessions (id) on delete cascade,
  movement_type public.cash_movement_type not null,
  amount numeric(12,2) not null,
  reference_type text,
  reference_id uuid,
  description text,
  recorded_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists idx_cash_movements_session on public.cash_movements (cash_session_id, created_at);
create index if not exists idx_cash_movements_type on public.cash_movements (movement_type);

-- -----------------------------------------------------------------------------
-- 12. RLS enablement and baseline read policies
-- -----------------------------------------------------------------------------
alter table public.customers enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.payments enable row level security;
alter table public.payment_attempts enable row level security;
alter table public.payment_callbacks enable row level security;
alter table public.payment_allocations enable row level security;
alter table public.refunds enable row level security;
alter table public.refund_items enable row level security;
alter table public.receipts enable row level security;
alter table public.receipt_prints enable row level security;
alter table public.cash_sessions enable row level security;
alter table public.cash_movements enable row level security;

drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers
  for select to authenticated using (public.is_staff());

drop policy if exists sales_read on public.sales;
create policy sales_read on public.sales
  for select to authenticated using (public.is_staff());

drop policy if exists sale_items_read on public.sale_items;
create policy sale_items_read on public.sale_items
  for select to authenticated using (public.is_staff());

drop policy if exists payments_read on public.payments;
create policy payments_read on public.payments
  for select to authenticated using (public.is_staff());

drop policy if exists payment_attempts_read on public.payment_attempts;
create policy payment_attempts_read on public.payment_attempts
  for select to authenticated using (public.is_staff());

drop policy if exists payment_callbacks_read on public.payment_callbacks;
create policy payment_callbacks_read on public.payment_callbacks
  for select to authenticated using (public.is_admin_or_above());

drop policy if exists payment_allocations_read on public.payment_allocations;
create policy payment_allocations_read on public.payment_allocations
  for select to authenticated using (public.is_staff());

drop policy if exists refunds_read on public.refunds;
create policy refunds_read on public.refunds
  for select to authenticated using (public.is_staff());

drop policy if exists refund_items_read on public.refund_items;
create policy refund_items_read on public.refund_items
  for select to authenticated using (public.is_staff());

drop policy if exists receipts_read on public.receipts;
create policy receipts_read on public.receipts
  for select to authenticated using (public.is_staff());

drop policy if exists receipt_prints_read on public.receipt_prints;
create policy receipt_prints_read on public.receipt_prints
  for select to authenticated using (public.is_staff());

drop policy if exists cash_sessions_read on public.cash_sessions;
create policy cash_sessions_read on public.cash_sessions
  for select to authenticated
  using (public.can_view_financials() or cashier_id = auth.uid());

drop policy if exists cash_movements_read on public.cash_movements;
create policy cash_movements_read on public.cash_movements
  for select to authenticated using (
    public.can_view_financials()
    or exists (
      select 1 from public.cash_sessions cs
      where cs.id = cash_movements.cash_session_id and cs.cashier_id = auth.uid()
    )
  );
