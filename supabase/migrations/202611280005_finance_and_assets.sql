-- =============================================================================
-- 202611280005_finance_and_assets.sql
-- -----------------------------------------------------------------------------
-- Double-entry accounting core, expense management, and fixed-asset tracking.
--
-- Ledger rules:
--   * journal_entries is the transaction header; ledger_entries holds the lines.
--   * Every posted entry must balance: SUM(debit) = SUM(credit).
--   * Liabilities/revenue credit-normal; assets/expenses debit-normal.
--   * Ledger rows are append-only. Corrections are reversing entries, never edits.
--   * Posting happens only through SECURITY DEFINER functions (migration 10).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enumerated types
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'account_type' and n.nspname = 'public') then
    create type public.account_type as enum ('asset', 'liability', 'equity', 'revenue', 'expense');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'normal_balance' and n.nspname = 'public') then
    create type public.normal_balance as enum ('debit', 'credit');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'journal_status' and n.nspname = 'public') then
    create type public.journal_status as enum ('draft', 'posted', 'reversed');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'expense_status' and n.nspname = 'public') then
    create type public.expense_status as enum ('draft', 'pending_approval', 'approved', 'rejected', 'reimbursed');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'asset_status' and n.nspname = 'public') then
    create type public.asset_status as enum ('active', 'in_repair', 'retired', 'lost', 'disposed');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'asset_condition' and n.nspname = 'public') then
    create type public.asset_condition as enum ('new', 'good', 'fair', 'poor', 'faulty');
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Chart of accounts
-- -----------------------------------------------------------------------------
create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  account_type public.account_type not null,
  normal_balance public.normal_balance not null,
  parent_id uuid references public.accounts (id) on delete set null,
  description text,
  is_system boolean not null default false,
  is_contra boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint accounts_code_unique unique (code),
  -- Contra accounts (e.g. Sales Discounts, Sales Returns) deliberately carry the
  -- opposite normal balance to their parent type.
  constraint accounts_normal_balance_valid check (
    case
      when is_contra then
        normal_balance::text <> case when account_type in ('asset', 'expense') then 'debit' else 'credit' end
      else
        (account_type in ('asset', 'expense') and normal_balance = 'debit')
        or (account_type in ('liability', 'equity', 'revenue') and normal_balance = 'credit')
    end
  )
);

create index if not exists idx_accounts_type on public.accounts (account_type);
create index if not exists idx_accounts_active on public.accounts (is_active);

drop trigger if exists trg_accounts_updated_at on public.accounts;
create trigger trg_accounts_updated_at
  before update on public.accounts
  for each row execute function public.set_updated_at();

comment on table public.accounts is
  'Chart of accounts. Codes are stable: business functions look accounts up by code.';

-- -----------------------------------------------------------------------------
-- 3. Journal
-- -----------------------------------------------------------------------------
create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  entry_number text not null,
  entry_date date not null default public.local_date(),
  description text not null,
  reference_type text,
  reference_id uuid,
  status public.journal_status not null default 'posted',
  total_debit numeric(12,2) not null default 0 check (total_debit >= 0),
  total_credit numeric(12,2) not null default 0 check (total_credit >= 0),
  reversed_entry_id uuid references public.journal_entries (id) on delete set null,
  posted_by uuid,
  posted_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint journal_entries_balanced check (
    status <> 'posted' or public.round_money(total_debit) = public.round_money(total_credit)
  ),
  constraint journal_entries_non_zero check (
    status <> 'posted' or total_debit > 0
  )
);

create unique index if not exists uq_journal_entries_number on public.journal_entries (entry_number);
create index if not exists idx_journal_entries_date on public.journal_entries (entry_date desc);
create index if not exists idx_journal_entries_reference on public.journal_entries (reference_type, reference_id);
create unique index if not exists uq_journal_entries_reference_once
  on public.journal_entries (reference_type, reference_id)
  where reference_type is not null and reference_id is not null and status = 'posted';

comment on index uq_journal_entries_reference_once is
  'Prevents double posting of accounting for the same business document.';

create table if not exists public.ledger_entries (
  id bigserial primary key,
  journal_entry_id uuid not null references public.journal_entries (id) on delete restrict,
  account_id uuid not null references public.accounts (id) on delete restrict,
  debit numeric(12,2) not null default 0 check (debit >= 0),
  credit numeric(12,2) not null default 0 check (credit >= 0),
  description text,
  created_at timestamptz not null default now(),
  constraint ledger_entries_one_side check (
    (debit > 0 and credit = 0) or (credit > 0 and debit = 0)
  )
);

create index if not exists idx_ledger_entries_journal on public.ledger_entries (journal_entry_id);
create index if not exists idx_ledger_entries_account on public.ledger_entries (account_id);

drop trigger if exists trg_ledger_entries_append_only on public.ledger_entries;
create trigger trg_ledger_entries_append_only
  before update or delete on public.ledger_entries
  for each row execute function public.prevent_mutation();

-- Posted journals may not be edited or deleted; commercial records are corrected
-- by posting a reversing entry instead.
create or replace function public.guard_journal_entries()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'posted' then
      raise exception 'Posted journal entries cannot be deleted; post a reversing entry instead'
        using errcode = 'restrict_violation';
    end if;
    return old;
  end if;

  if old.status = 'posted' and new.status = 'posted' then
    raise exception 'Posted journal entries are immutable; post a reversing entry instead'
      using errcode = 'restrict_violation';
  end if;

  return new;
end
$$;

drop trigger if exists trg_journal_entries_guard on public.journal_entries;
create trigger trg_journal_entries_guard
  before update or delete on public.journal_entries
  for each row execute function public.guard_journal_entries();

-- -----------------------------------------------------------------------------
-- 4. Expense management
-- -----------------------------------------------------------------------------
create table if not exists public.expense_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null,
  description text,
  account_id uuid references public.accounts (id) on delete set null,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_expense_categories_slug on public.expense_categories (lower(slug));

drop trigger if exists trg_expense_categories_updated_at on public.expense_categories;
create trigger trg_expense_categories_updated_at
  before update on public.expense_categories
  for each row execute function public.set_updated_at();

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  expense_number text not null,
  category_id uuid not null references public.expense_categories (id) on delete restrict,
  description text not null,
  amount numeric(12,2) not null check (amount > 0),
  currency text not null default 'KES' check (currency = 'KES'),
  payment_method public.payment_method not null default 'cash'
    check (payment_method in ('cash', 'mpesa', 'card', 'bank_transfer')),
  reference text,
  supplier_id uuid references public.suppliers (id) on delete set null,
  expense_date date not null default public.local_date(),
  status public.expense_status not null default 'pending_approval',
  attachment_url text,
  cash_session_id uuid references public.cash_sessions (id) on delete set null,
  recorded_by uuid,
  approved_by uuid,
  approved_at timestamptz,
  rejection_reason text,
  journal_entry_id uuid references public.journal_entries (id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expenses_description_not_blank check (char_length(trim(description)) > 0)
);

create unique index if not exists uq_expenses_number on public.expenses (expense_number);
create index if not exists idx_expenses_date on public.expenses (expense_date desc);
create index if not exists idx_expenses_category on public.expenses (category_id);
create index if not exists idx_expenses_status on public.expenses (status);

drop trigger if exists trg_expenses_updated_at on public.expenses;
create trigger trg_expenses_updated_at
  before update on public.expenses
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Assets and maintenance
-- -----------------------------------------------------------------------------
create table if not exists public.assets (
  id uuid primary key default gen_random_uuid(),
  asset_number text not null,
  name text not null,
  category text not null default 'computer'
    check (category in ('computer', 'laptop', 'printer', 'photocopier', 'scanner', 'router',
                        'laminator', 'ups', 'furniture', 'network', 'other')),
  serial_number text,
  model text,
  manufacturer text,
  location text,
  purchase_date date,
  purchase_cost numeric(12,2) not null default 0 check (purchase_cost >= 0),
  current_value numeric(12,2) not null default 0 check (current_value >= 0),
  warranty_expiry date,
  condition public.asset_condition not null default 'good',
  status public.asset_status not null default 'active',
  workstation_id uuid references public.workstations (id) on delete set null,
  assigned_to uuid,
  supplier_id uuid references public.suppliers (id) on delete set null,
  depreciation_rate numeric(6,3) not null default 0 check (depreciation_rate >= 0 and depreciation_rate <= 100),
  total_repair_cost numeric(12,2) not null default 0 check (total_repair_cost >= 0),
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assets_name_not_blank check (char_length(trim(name)) > 0)
);

create unique index if not exists uq_assets_number on public.assets (lower(asset_number));
create index if not exists idx_assets_category on public.assets (category);
create index if not exists idx_assets_status on public.assets (status);
create index if not exists idx_assets_serial on public.assets (serial_number);

drop trigger if exists trg_assets_updated_at on public.assets;
create trigger trg_assets_updated_at
  before update on public.assets
  for each row execute function public.set_updated_at();

create table if not exists public.maintenance_records (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.assets (id) on delete cascade,
  maintenance_type text not null default 'repair'
    check (maintenance_type in ('repair', 'service', 'upgrade', 'inspection', 'replacement')),
  description text not null,
  performed_by text,
  vendor text,
  cost numeric(12,2) not null default 0 check (cost >= 0),
  started_at date not null default public.local_date(),
  completed_at date,
  downtime_hours numeric(8,2) not null default 0 check (downtime_hours >= 0),
  status text not null default 'open' check (status in ('open', 'in_progress', 'completed', 'cancelled')),
  attachment_url text,
  expense_id uuid references public.expenses (id) on delete set null,
  recorded_by uuid,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_maintenance_asset on public.maintenance_records (asset_id, started_at desc);
create index if not exists idx_maintenance_status on public.maintenance_records (status);

drop trigger if exists trg_maintenance_records_updated_at on public.maintenance_records;
create trigger trg_maintenance_records_updated_at
  before update on public.maintenance_records
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. RLS enablement and baseline read policies
-- -----------------------------------------------------------------------------
alter table public.accounts enable row level security;
alter table public.journal_entries enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.expense_categories enable row level security;
alter table public.expenses enable row level security;
alter table public.assets enable row level security;
alter table public.maintenance_records enable row level security;

drop policy if exists accounts_read on public.accounts;
create policy accounts_read on public.accounts
  for select to authenticated using (public.can_view_financials());

drop policy if exists journal_entries_read on public.journal_entries;
create policy journal_entries_read on public.journal_entries
  for select to authenticated using (public.can_view_financials());

drop policy if exists ledger_entries_read on public.ledger_entries;
create policy ledger_entries_read on public.ledger_entries
  for select to authenticated using (public.can_view_financials());

drop policy if exists expense_categories_read on public.expense_categories;
create policy expense_categories_read on public.expense_categories
  for select to authenticated using (public.is_staff());

drop policy if exists expenses_read on public.expenses;
create policy expenses_read on public.expenses
  for select to authenticated using (public.can_view_financials());

drop policy if exists assets_read on public.assets;
create policy assets_read on public.assets
  for select to authenticated using (public.is_staff());

drop policy if exists maintenance_records_read on public.maintenance_records;
create policy maintenance_records_read on public.maintenance_records
  for select to authenticated using (public.is_staff());

-- -----------------------------------------------------------------------------
-- 7. Seed the chart of accounts (stable codes used by every posting function)
-- -----------------------------------------------------------------------------
insert into public.accounts (code, name, account_type, normal_balance, is_system, is_contra, description) values
  ('1000', 'Cash on Hand',                     'asset',     'debit',  true, false, 'Physical cash drawer and safe'),
  ('1010', 'M-Pesa Clearing Account',          'asset',     'debit',  true, false, 'Funds in transit from Safaricom until settled'),
  ('1020', 'Card Clearing Account',            'asset',     'debit',  true, false, 'Card acquirer settlements in transit'),
  ('1030', 'Bank Account',                     'asset',     'debit',  true, false, 'Business bank account'),
  ('1040', 'Inventory Asset',                  'asset',     'debit',  true, false, 'Value of stock on hand at cost'),
  ('1100', 'Accounts Receivable - Customers',  'asset',     'debit',  true, false, 'Customer credit balances owed to the business'),
  ('1200', 'Equipment & Fixed Assets',         'asset',     'debit',  true, false, 'Computers, printers and other equipment'),
  ('2000', 'Accounts Payable - Suppliers',     'liability', 'credit', true, false, 'Amounts owed to suppliers'),
  ('2100', 'Customer Deposits & Advances',     'liability', 'credit', true, false, 'Money received before service delivery'),
  ('3000', 'Owner Capital',                    'equity',    'credit', true, false, 'Owner investment'),
  ('3100', 'Retained Earnings',                'equity',    'credit', true, false, 'Accumulated business earnings'),
  ('4000', 'Product Sales Revenue',            'revenue',   'credit', true, false, 'Revenue from goods sold'),
  ('4010', 'Service Revenue',                  'revenue',   'credit', true, false, 'Revenue from cyber and printing services'),
  ('4020', 'Internet & Session Revenue',       'revenue',   'credit', true, false, 'Workstation and internet session billing'),
  ('4100', 'Sales Discounts',                  'revenue',   'debit',  true, true,  'Discounts granted to customers (contra-revenue)'),
  ('4200', 'Sales Returns & Refunds',          'revenue',   'debit',  true, true,  'Refunds issued against sales (contra-revenue)'),
  ('5000', 'Cost of Goods Sold',               'expense',   'debit',  true, false, 'Cost of products sold'),
  ('5010', 'Cost of Services Rendered',        'expense',   'debit',  true, false, 'Direct costs of services delivered'),
  ('5100', 'Inventory Adjustments & Shrinkage','expense',   'debit',  true, false, 'Stock variances, damage and loss'),
  ('6000', 'Rent Expense',                     'expense',   'debit',  true, false, 'Business premises rent'),
  ('6010', 'Electricity & Water',              'expense',   'debit',  true, false, 'Utilities'),
  ('6020', 'Internet & Airtime',               'expense',   'debit',  true, false, 'Connectivity and communication'),
  ('6030', 'Salaries & Wages',                 'expense',   'debit',  true, false, 'Staff remuneration'),
  ('6040', 'Stationery & Consumables',         'expense',   'debit',  true, false, 'Paper, toner, ink and office supplies'),
  ('6050', 'Repairs & Maintenance',            'expense',   'debit',  true, false, 'Equipment servicing and repairs'),
  ('6060', 'Transport & Logistics',            'expense',   'debit',  true, false, 'Travel and delivery costs'),
  ('6070', 'Licences & Compliance',            'expense',   'debit',  true, false, 'Business permits and regulatory fees'),
  ('6080', 'Marketing & Advertising',          'expense',   'debit',  true, false, 'Promotion and advertising costs'),
  ('6090', 'Bank Charges & Payment Fees',      'expense',   'debit',  true, false, 'Transaction and settlement fees'),
  ('6100', 'Equipment Purchase',               'expense',   'debit',  true, false, 'Capital equipment purchased outright'),
  ('6990', 'Other Operating Expenses',         'expense',   'debit',  true, false, 'Miscellaneous operating expenses')
on conflict (code) do nothing;

insert into public.expense_categories (name, slug, description, account_id, sort_order)
select v.name, v.slug, v.description, a.id, v.sort_order
from (values
  ('Rent', 'rent', 'Premises rent', '6000', 10),
  ('Electricity & Water', 'utilities', 'Utility bills', '6010', 20),
  ('Internet & Airtime', 'internet', 'Connectivity, data and airtime', '6020', 30),
  ('Salaries & Wages', 'salaries', 'Staff salaries and casual wages', '6030', 40),
  ('Stationery & Consumables', 'stationery', 'Paper, toner, ink and consumables', '6040', 50),
  ('Repairs & Maintenance', 'maintenance', 'Equipment repairs and servicing', '6050', 60),
  ('Transport', 'transport', 'Transport and delivery', '6060', 70),
  ('Equipment Purchase', 'equipment', 'Computers, printers and equipment', '6100', 80),
  ('Licences & Compliance', 'licences', 'Permits and regulatory fees', '6070', 90),
  ('Marketing', 'marketing', 'Advertising and promotion', '6080', 100),
  ('Bank Charges', 'bank-charges', 'Bank and payment provider fees', '6090', 110),
  ('Other', 'other', 'Miscellaneous expenses', '6990', 999)
) as v(name, slug, description, account_code, sort_order)
left join public.accounts a on a.code = v.account_code
where not exists (select 1 from public.expense_categories ec where lower(ec.slug) = lower(v.slug));
