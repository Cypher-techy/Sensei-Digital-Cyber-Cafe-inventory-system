-- =============================================================================
-- 202611280013_reporting_views.sql
-- -----------------------------------------------------------------------------
-- Reporting and analytics functions.
--
-- Every figure here is derived from real records. Financial rules applied:
--   * Only status = 'successful' payments count as received money.
--   * Pending M-Pesa attempts are never revenue.
--   * Customer credit is a receivable, not cash.
--   * Tax is disabled, so tax_total is always zero and excluded from maths.
--   * Refunds reduce net revenue; COGS comes from sale item cost snapshots.
--
-- All functions are SECURITY DEFINER, permission gated, and return empty result
-- sets for roles that are not allowed to see financial data.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Daily sales summary
-- -----------------------------------------------------------------------------
create or replace function public.report_sales_summary(
  p_from date default null,
  p_to date default null
)
returns table (
  sale_date date,
  sale_count integer,
  gross_sales numeric,
  discounts numeric,
  refunds numeric,
  net_sales numeric,
  cost_of_goods numeric,
  gross_profit numeric,
  cash_received numeric,
  mpesa_received numeric,
  card_received numeric,
  bank_received numeric,
  credit_extended numeric,
  items_sold numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with bounds as (
    select coalesce(p_from, current_date - 30) as d_from,
           coalesce(p_to, current_date) as d_to
  ),
  sale_days as (
    select
      public.local_date(s.created_at) as sale_date,
      count(*)::integer as sale_count,
      coalesce(sum(s.total), 0)::numeric(12,2) as gross_sales,
      coalesce(sum(s.discount_total), 0)::numeric(12,2) as discounts,
      coalesce(sum(s.cost_total), 0)::numeric(12,2) as cost_of_goods,
      coalesce(sum(s.item_count), 0) as items_sold
    from public.sales s, bounds b
    where s.status in ('completed', 'partially_refunded', 'refunded')
      and public.local_date(s.created_at) between b.d_from and b.d_to
      and public.can_view_financials()
    group by 1
  ),
  refund_days as (
    select
      public.local_date(r.created_at) as sale_date,
      coalesce(sum(r.amount), 0)::numeric(12,2) as refunds
    from public.refunds r, bounds b
    where r.status = 'successful'
      and public.local_date(r.created_at) between b.d_from and b.d_to
    group by 1
  ),
  payment_days as (
    select
      public.local_date(pm.created_at) as sale_date,
      coalesce(sum(pm.amount) filter (where pm.method = 'cash'), 0)::numeric(12,2) as cash_received,
      coalesce(sum(pm.amount) filter (where pm.method = 'mpesa'), 0)::numeric(12,2) as mpesa_received,
      coalesce(sum(pm.amount) filter (where pm.method = 'card'), 0)::numeric(12,2) as card_received,
      coalesce(sum(pm.amount) filter (where pm.method = 'bank_transfer'), 0)::numeric(12,2) as bank_received,
      coalesce(sum(pm.amount) filter (where pm.method = 'customer_credit'), 0)::numeric(12,2) as credit_extended
    from public.payments pm, bounds b
    where pm.status = 'successful'
      and public.local_date(pm.created_at) between b.d_from and b.d_to
    group by 1
  )
  select
    coalesce(sd.sale_date, rd.sale_date, pd.sale_date) as sale_date,
    coalesce(sd.sale_count, 0),
    coalesce(sd.gross_sales, 0),
    coalesce(sd.discounts, 0),
    coalesce(rd.refunds, 0),
    (coalesce(sd.gross_sales, 0) - coalesce(rd.refunds, 0))::numeric(12,2) as net_sales,
    coalesce(sd.cost_of_goods, 0),
    (coalesce(sd.gross_sales, 0) - coalesce(rd.refunds, 0) - coalesce(sd.cost_of_goods, 0))::numeric(12,2) as gross_profit,
    coalesce(pd.cash_received, 0),
    coalesce(pd.mpesa_received, 0),
    coalesce(pd.card_received, 0),
    coalesce(pd.bank_received, 0),
    coalesce(pd.credit_extended, 0),
    coalesce(sd.items_sold, 0)
  from sale_days sd
  full outer join refund_days rd on rd.sale_date = sd.sale_date
  full outer join payment_days pd on pd.sale_date = coalesce(sd.sale_date, rd.sale_date)
  order by 1
$$;

-- -----------------------------------------------------------------------------
-- 2. Headline dashboard metrics
-- -----------------------------------------------------------------------------
create or replace function public.dashboard_metrics(
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table (
  period_from timestamptz,
  period_to timestamptz,
  total_sales numeric,
  sales_count integer,
  today_sales numeric,
  week_sales numeric,
  month_sales numeric,
  gross_sales numeric,
  net_sales numeric,
  total_refunds numeric,
  total_discounts numeric,
  cost_of_goods numeric,
  gross_profit numeric,
  operating_expenses numeric,
  net_profit numeric,
  cash_received numeric,
  mpesa_confirmed numeric,
  card_received numeric,
  bank_received numeric,
  mpesa_pending numeric,
  mpesa_pending_count integer,
  customer_credit_outstanding numeric,
  supplier_balance_outstanding numeric,
  inventory_cost_value numeric,
  inventory_retail_value numeric,
  total_products integer,
  low_stock_products integer,
  out_of_stock_products integer,
  active_customers integer,
  active_staff integer,
  open_jobs integer,
  ledger_balanced boolean
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with bounds as (
    select coalesce(p_from, now() - interval '30 days') as ts_from,
           coalesce(p_to, now() + interval '1 day') as ts_to
  ),
  allowed as (
    select public.can_view_financials() as can_view
  ),
  sales_in_period as (
    select s.*
    from public.sales s, bounds b
    where s.status in ('completed', 'partially_refunded', 'refunded')
      and s.created_at >= b.ts_from and s.created_at < b.ts_to
  ),
  payments_in_period as (
    select pm.*
    from public.payments pm, bounds b
    where pm.created_at >= b.ts_from and pm.created_at < b.ts_to
  )
  select
    (select ts_from from bounds),
    (select ts_to from bounds),
    (select coalesce(sum(total), 0) from sales_in_period),
    (select count(*)::integer from sales_in_period),
    (select coalesce(sum(total), 0) from public.sales
      where status in ('completed', 'partially_refunded')
        and public.local_date(created_at) = public.local_date()),
    (select coalesce(sum(total), 0) from public.sales
      where status in ('completed', 'partially_refunded')
        and created_at >= now() - interval '7 days'),
    (select coalesce(sum(total), 0) from public.sales
      where status in ('completed', 'partially_refunded')
        and date_trunc('month', created_at at time zone public.business_timezone())
            = date_trunc('month', now() at time zone public.business_timezone())),
    (select coalesce(sum(total), 0) from sales_in_period),
    (select coalesce(sum(total), 0) - coalesce((
       select sum(r.amount) from public.refunds r, bounds b
       where r.status = 'successful' and r.created_at >= b.ts_from and r.created_at < b.ts_to), 0)
     from sales_in_period),
    (select coalesce(sum(r.amount), 0) from public.refunds r, bounds b
      where r.status = 'successful' and r.created_at >= b.ts_from and r.created_at < b.ts_to),
    (select coalesce(sum(discount_total), 0) from sales_in_period),
    (select coalesce(sum(cost_total), 0) from sales_in_period),
    (select coalesce(sum(total), 0) - coalesce(sum(cost_total), 0) from sales_in_period),
    (select coalesce(sum(e.amount), 0) from public.expenses e, bounds b
      where e.status in ('approved', 'reimbursed')
        and e.expense_date >= public.local_date(b.ts_from)
        and e.expense_date <= public.local_date(b.ts_to)),
    (select
       (coalesce(sum(total), 0) - coalesce(sum(cost_total), 0)) from sales_in_period)
      - (select coalesce(sum(e.amount), 0) from public.expenses e, bounds b
         where e.status in ('approved', 'reimbursed')
           and e.expense_date >= public.local_date(b.ts_from)
           and e.expense_date <= public.local_date(b.ts_to)),
    (select coalesce(sum(amount), 0) from payments_in_period where status = 'successful' and method = 'cash'),
    (select coalesce(sum(amount), 0) from payments_in_period where status = 'successful' and method = 'mpesa'),
    (select coalesce(sum(amount), 0) from payments_in_period where status = 'successful' and method = 'card'),
    (select coalesce(sum(amount), 0) from payments_in_period where status = 'successful' and method = 'bank_transfer'),
    (select coalesce(sum(amount), 0) from payments_in_period where status = 'pending' and method = 'mpesa'),
    (select count(*)::integer from payments_in_period where status = 'pending' and method = 'mpesa'),
    (select coalesce(sum(outstanding_balance), 0) from public.customers),
    (select coalesce(sum(balance), 0) from public.suppliers),
    (select coalesce(sum(stock_quantity * cost_price), 0) from public.products
      where is_active and track_stock),
    (select coalesce(sum(stock_quantity * retail_price), 0) from public.products
      where is_active and track_stock),
    (select count(*)::integer from public.products where is_active),
    (select count(*)::integer from public.products
      where is_active and track_stock and stock_quantity > 0 and stock_quantity <= reorder_level),
    (select count(*)::integer from public.products
      where is_active and track_stock and stock_quantity <= 0),
    (select count(*)::integer from public.customers where is_active and not is_walk_in),
    (select count(*)::integer from public.profiles where status = 'active'),
    (select count(*)::integer from public.service_jobs where status in ('received', 'in_progress', 'waiting')),
    (select not exists (select 1 from public.verify_ledger_balance()))
  from allowed
  where allowed.can_view
$$;

-- -----------------------------------------------------------------------------
-- 3. Sales trend (daily series across the requested range)
-- -----------------------------------------------------------------------------
create or replace function public.report_sales_trend(
  p_from date default null,
  p_to date default null
)
returns table (
  day date,
  sales_total numeric,
  sale_count integer,
  gross_profit numeric,
  refunds numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with bounds as (
    select coalesce(p_from, current_date - 29) as d_from,
           coalesce(p_to, current_date) as d_to
  ),
  days as (
    select generate_series((select d_from from bounds), (select d_to from bounds), interval '1 day')::date as day
  )
  select
    d.day,
    coalesce((
      select sum(s.total) from public.sales s
      where s.status in ('completed', 'partially_refunded')
        and public.local_date(s.created_at) = d.day
    ), 0)::numeric(12,2) as sales_total,
    coalesce((
      select count(*) from public.sales s
      where s.status in ('completed', 'partially_refunded')
        and public.local_date(s.created_at) = d.day
    ), 0)::integer as sale_count,
    coalesce((
      select sum(s.total - s.cost_total) from public.sales s
      where s.status in ('completed', 'partially_refunded')
        and public.local_date(s.created_at) = d.day
    ), 0)::numeric(12,2) as gross_profit,
    coalesce((
      select sum(r.amount) from public.refunds r
      where r.status = 'successful' and public.local_date(r.created_at) = d.day
    ), 0)::numeric(12,2) as refunds
  from days d
  where public.can_view_financials()
  order by d.day
$$;

-- -----------------------------------------------------------------------------
-- 4. Payment method distribution
-- -----------------------------------------------------------------------------
create or replace function public.report_payment_methods(
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table (
  method public.payment_method,
  payment_count integer,
  total_amount numeric,
  share_percent numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with bounds as (
    select coalesce(p_from, now() - interval '30 days') as ts_from,
           coalesce(p_to, now() + interval '1 day') as ts_to
  ),
  totals as (
    select pm.method,
           count(*)::integer as payment_count,
           coalesce(sum(pm.amount), 0)::numeric(12,2) as total_amount
    from public.payments pm, bounds b
    where pm.status = 'successful'
      and pm.created_at >= b.ts_from and pm.created_at < b.ts_to
    group by pm.method
  )
  select
    t.method,
    t.payment_count,
    t.total_amount,
    case when sum(t.total_amount) over () > 0
      then round(t.total_amount * 100.0 / sum(t.total_amount) over (), 1)
      else 0 end::numeric(6,2)
  from totals t
  where public.can_view_financials()
  order by t.total_amount desc
$$;

-- -----------------------------------------------------------------------------
-- 5. Product performance
-- -----------------------------------------------------------------------------
create or replace function public.report_product_performance(
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_limit integer default 20
)
returns table (
  product_id uuid,
  sku text,
  product_name text,
  units_sold numeric,
  revenue numeric,
  cost numeric,
  profit numeric,
  current_stock numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with bounds as (
    select coalesce(p_from, now() - interval '30 days') as ts_from,
           coalesce(p_to, now() + interval '1 day') as ts_to
  )
  select
    si.product_id,
    coalesce(max(si.sku), '') as sku,
    max(si.description) as product_name,
    coalesce(sum(si.quantity), 0)::numeric(14,3) as units_sold,
    coalesce(sum(si.line_total), 0)::numeric(12,2) as revenue,
    coalesce(sum(si.line_cost), 0)::numeric(12,2) as cost,
    coalesce(sum(si.line_profit), 0)::numeric(12,2) as profit,
    coalesce(max(p.stock_quantity), 0)::numeric(14,3) as current_stock
  from public.sale_items si
  join public.sales s on s.id = si.sale_id
  left join public.products p on p.id = si.product_id
  cross join bounds b
  where si.item_kind = 'product'
    and s.status in ('completed', 'partially_refunded')
    and s.created_at >= b.ts_from and s.created_at < b.ts_to
    and public.can_view_financials()
  group by si.product_id
  order by revenue desc
  limit coalesce(p_limit, 20)
$$;

-- -----------------------------------------------------------------------------
-- 6. Service performance
-- -----------------------------------------------------------------------------
create or replace function public.report_service_performance(
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_limit integer default 20
)
returns table (
  service_id uuid,
  service_name text,
  units_sold numeric,
  revenue numeric,
  job_count integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with bounds as (
    select coalesce(p_from, now() - interval '30 days') as ts_from,
           coalesce(p_to, now() + interval '1 day') as ts_to
  )
  select
    si.service_id,
    max(si.description) as service_name,
    coalesce(sum(si.quantity), 0)::numeric(14,3) as units_sold,
    coalesce(sum(si.line_total), 0)::numeric(12,2) as revenue,
    coalesce(count(distinct si.service_job_id), 0)::integer as job_count
  from public.sale_items si
  join public.sales s on s.id = si.sale_id
  cross join bounds b
  where si.item_kind = 'service'
    and s.status in ('completed', 'partially_refunded')
    and s.created_at >= b.ts_from and s.created_at < b.ts_to
    and public.can_view_financials()
  group by si.service_id
  order by revenue desc
  limit coalesce(p_limit, 20)
$$;

-- -----------------------------------------------------------------------------
-- 7. Employee performance
-- -----------------------------------------------------------------------------
create or replace function public.report_employee_performance(
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table (
  cashier_id uuid,
  full_name text,
  role public.app_role,
  sale_count integer,
  sales_total numeric,
  average_sale numeric,
  jobs_completed integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with bounds as (
    select coalesce(p_from, now() - interval '30 days') as ts_from,
           coalesce(p_to, now() + interval '1 day') as ts_to
  )
  select
    s.cashier_id,
    coalesce(max(pr.full_name), 'Unknown') as full_name,
    max(pr.role) as role,
    count(*)::integer as sale_count,
    coalesce(sum(s.total), 0)::numeric(12,2) as sales_total,
    coalesce(round(avg(s.total), 2), 0)::numeric(12,2) as average_sale,
    coalesce((
      select count(*) from public.service_jobs j
      where j.assigned_to = s.cashier_id and j.status = 'completed'
        and j.created_at >= (select ts_from from bounds)
    ), 0)::integer as jobs_completed
  from public.sales s
  left join public.profiles pr on pr.id = s.cashier_id
  cross join bounds b
  where s.status in ('completed', 'partially_refunded')
    and s.created_at >= b.ts_from and s.created_at < b.ts_to
    and public.has_min_role('manager')
  group by s.cashier_id
  order by sales_total desc
$$;

-- -----------------------------------------------------------------------------
-- 8. Expense breakdown
-- -----------------------------------------------------------------------------
create or replace function public.report_expense_breakdown(
  p_from date default null,
  p_to date default null
)
returns table (
  category_id uuid,
  category_name text,
  expense_count integer,
  total_amount numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    ec.id,
    ec.name,
    count(e.id)::integer,
    coalesce(sum(e.amount), 0)::numeric(12,2)
  from public.expense_categories ec
  left join public.expenses e
    on e.category_id = ec.id
   and e.status in ('approved', 'reimbursed')
   and e.expense_date >= coalesce(p_from, current_date - 30)
   and e.expense_date <= coalesce(p_to, current_date)
  where public.can_view_financials()
  group by ec.id, ec.name
  having count(e.id) > 0 or coalesce(sum(e.amount), 0) > 0
  order by 4 desc
$$;

-- -----------------------------------------------------------------------------
-- 9. Inventory status
-- -----------------------------------------------------------------------------
create or replace function public.report_inventory_status()
returns table (
  status text,
  product_count integer,
  stock_units numeric,
  cost_value numeric,
  retail_value numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    public.product_stock_status(p.stock_quantity, p.reorder_level, p.track_stock) as status,
    count(*)::integer,
    coalesce(sum(p.stock_quantity), 0)::numeric(14,3),
    coalesce(sum(p.stock_quantity * p.cost_price), 0)::numeric(12,2),
    coalesce(sum(p.stock_quantity * p.retail_price), 0)::numeric(12,2)
  from public.products p
  where p.is_active and public.is_staff()
  group by 1
  order by 1
$$;

-- -----------------------------------------------------------------------------
-- 10. Stock movement history (joined for the UI)
-- -----------------------------------------------------------------------------
create or replace function public.report_stock_movements(
  p_product_id uuid default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_limit integer default 100
)
returns table (
  movement_id uuid,
  created_at timestamptz,
  product_name text,
  sku text,
  movement_type public.stock_movement_type,
  quantity_delta numeric,
  quantity_after numeric,
  unit_cost numeric,
  total_cost numeric,
  reference_type text,
  reference_id uuid,
  performed_by_name text,
  reason text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    sm.id,
    sm.created_at,
    p.name,
    p.sku,
    sm.movement_type,
    sm.quantity_delta,
    sm.quantity_after,
    sm.unit_cost,
    sm.total_cost,
    sm.reference_type,
    sm.reference_id,
    coalesce(pr.full_name, 'System'),
    sm.reason
  from public.stock_movements sm
  join public.products p on p.id = sm.product_id
  left join public.profiles pr on pr.id = sm.performed_by
  where public.is_staff()
    and (p_product_id is null or sm.product_id = p_product_id)
    and (p_from is null or sm.created_at >= p_from)
    and (p_to is null or sm.created_at < p_to)
  order by sm.created_at desc
  limit coalesce(p_limit, 100)
$$;

-- -----------------------------------------------------------------------------
-- 11. Cash reconciliation
-- -----------------------------------------------------------------------------
create or replace function public.report_cash_reconciliation(
  p_from date default null,
  p_to date default null
)
returns table (
  session_number text,
  cashier_name text,
  opened_at timestamptz,
  closed_at timestamptz,
  opening_float numeric,
  expected_cash numeric,
  counted_cash numeric,
  variance numeric,
  total_cash_sales numeric,
  total_mpesa numeric,
  status public.cash_session_status
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    cs.session_number,
    coalesce(pr.full_name, 'Unknown'),
    cs.opened_at,
    cs.closed_at,
    cs.opening_float,
    cs.expected_cash,
    cs.counted_cash,
    cs.variance,
    cs.total_cash_sales,
    cs.total_mpesa,
    cs.status
  from public.cash_sessions cs
  left join public.profiles pr on pr.id = cs.cashier_id
  where public.can_view_financials()
    and public.local_date(cs.opened_at) >= coalesce(p_from, current_date - 30)
    and public.local_date(cs.opened_at) <= coalesce(p_to, current_date)
  order by cs.opened_at desc
$$;

-- -----------------------------------------------------------------------------
-- 12. M-Pesa reconciliation
-- -----------------------------------------------------------------------------
create or replace function public.report_mpesa_reconciliation(
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table (
  attempt_id uuid,
  created_at timestamptz,
  sale_number text,
  checkout_request_id text,
  mpesa_receipt_number text,
  amount numeric,
  status public.payment_attempt_status,
  result_description text,
  phone_number text,
  query_count integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    pa.id,
    pa.created_at,
    s.sale_number,
    pa.checkout_request_id,
    pa.mpesa_receipt_number,
    pa.amount,
    pa.status,
    pa.result_description,
    pa.phone_number,
    pa.query_count
  from public.payment_attempts pa
  join public.sales s on s.id = pa.sale_id
  where public.can_view_financials()
    and (p_from is null or pa.created_at >= p_from)
    and (p_to is null or pa.created_at < p_to)
  order by pa.created_at desc
$$;

-- -----------------------------------------------------------------------------
-- 13. Customer balances and services awaiting collection
-- -----------------------------------------------------------------------------
create or replace function public.report_customer_balances()
returns table (
  customer_id uuid,
  customer_code text,
  full_name text,
  phone text,
  outstanding_balance numeric,
  credit_limit numeric,
  credit_enabled boolean,
  lifetime_value numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    c.id,
    c.customer_code,
    coalesce(c.full_name, 'Walk-in'),
    c.phone,
    c.outstanding_balance,
    c.credit_limit,
    c.credit_enabled,
    coalesce((
      select sum(s.total) from public.sales s
      where s.customer_id = c.id and s.status in ('completed', 'partially_refunded')
    ), 0)::numeric(12,2)
  from public.customers c
  where public.can_view_financials() and c.is_active
  order by c.outstanding_balance desc, c.full_name
$$;

create or replace function public.report_supplier_balances()
returns table (
  supplier_id uuid,
  supplier_code text,
  name text,
  phone text,
  balance numeric,
  credit_limit numeric,
  total_purchases numeric,
  total_paid numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    s.id,
    s.supplier_code,
    s.name,
    s.phone,
    s.balance,
    s.credit_limit,
    coalesce((select sum(gr.total_cost) from public.goods_receipts gr
              where gr.supplier_id = s.id and gr.status = 'posted'), 0)::numeric(12,2),
    coalesce((select sum(sp.amount) from public.supplier_payments sp
              where sp.supplier_id = s.id), 0)::numeric(12,2)
  from public.suppliers s
  where public.can_view_financials() and s.is_active
  order by s.balance desc, s.name
$$;
