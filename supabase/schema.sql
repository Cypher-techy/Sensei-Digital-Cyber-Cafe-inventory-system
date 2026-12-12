-- =============================================================================
-- Sensei Digital Cyber Cafe — complete schema
-- -----------------------------------------------------------------------------
-- GENERATED FILE. Do not edit: it is built from supabase/migrations/*.sql by
-- `node scripts/build-schema-bundle.mjs`. Edit the migrations and rebuild.
--
-- Use this to set up a project from the browser, with no Supabase CLI:
--   1. Supabase dashboard → SQL Editor → New query
--   2. Paste this entire file and run it once
--   3. Then run supabase/bootstrap-owner.sql to promote the first owner
--
-- It is safe to run again: every statement is idempotent (create ... if not
-- exists, create or replace, on conflict do nothing).
--
-- Migrations included: 15
--   202611280001_core_foundation.sql
--   202611280002_inventory_and_suppliers.sql
--   202611280003_sales_and_payments.sql
--   202611280004_services_and_operations.sql
--   202611280005_finance_and_assets.sql
--   202611280006_notifications_and_security.sql
--   202611280007_inventory_functions.sql
--   202611280008_checkout_functions.sql
--   202611280009_payment_functions.sql
--   202611280010_accounting_functions.sql
--   202611280011_rls_completion.sql
--   202611280012_notification_functions.sql
--   202611280013_reporting_views.sql
--   202611280014_payment_reference_relaxation.sql
--   202611280015_profile_backfill.sql
-- =============================================================================


-- =============================================================================
-- 202611280001_core_foundation.sql
-- =============================================================================
-- =============================================================================
-- 202611280001_core_foundation.sql
-- -----------------------------------------------------------------------------
-- Sensei Digital Cyber Cafe — Core foundation.
--
--   * Extensions and shared helper functions
--   * Role foundation (five operational roles + permission helpers)
--   * profiles (1:1 with auth.users) and account status
--   * system_settings / business_settings (single-business configuration)
--   * audit_logs (append-only security trail)
--   * document numbering counters (receipts, sales, jobs, purchase orders...)
--   * profile provisioning trigger for Supabase Auth
--
-- Conventions used across the whole schema:
--   * UUID primary keys (gen_random_uuid()).
--   * Money is NUMERIC(12,2). Never float.
--   * Quantities are NUMERIC(14,3).
--   * Timestamps are TIMESTAMPTZ stored in UTC; display uses Africa/Nairobi.
--   * Every table is created WITH RLS enabled; policies land in the dedicated
--     RLS migrations (000006 / 000011).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extensions (guarded so the file also runs on engines that ship these
--    functions in core, e.g. PostgreSQL 17+ gen_random_uuid).
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pgcrypto') then
    create extension if not exists pgcrypto;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_trgm') then
    create extension if not exists pg_trgm;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'btree_gin') then
    create extension if not exists btree_gin;
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Enumerated types
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'app_role' and n.nspname = 'public') then
    create type public.app_role as enum ('owner', 'admin', 'manager', 'cashier', 'employee');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'account_status' and n.nspname = 'public') then
    create type public.account_status as enum ('active', 'suspended', 'deactivated');
  end if;
end
$$;

comment on type public.app_role is
  'Operational roles. owner > admin > manager > cashier > employee.';
comment on type public.account_status is
  'Account lifecycle. Only active accounts may authenticate into business operations.';

-- -----------------------------------------------------------------------------
-- 3. Shared helper functions
-- -----------------------------------------------------------------------------

-- Generic updated_at maintenance -------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

comment on function public.set_updated_at() is
  'BEFORE UPDATE trigger function: stamps updated_at.';

-- Rounding helper for money math (banker's-free, deterministic).
create or replace function public.round_money(p_amount numeric)
returns numeric
language sql
immutable
as $$
  select round(coalesce(p_amount, 0)::numeric, 2)
$$;

-- -----------------------------------------------------------------------------
-- 4. Business + system settings (single business, no multi-tenant plumbing)
-- -----------------------------------------------------------------------------
create table if not exists public.business_settings (
  id boolean not null default true primary key,
  business_name text not null default 'Sensei Digital Cyber Cafe',
  legal_name text,
  phone text,
  email text,
  address_line text,
  city text default 'Nairobi',
  country text default 'Kenya',
  currency text not null default 'KES',
  currency_symbol text not null default 'KSh',
  timezone text not null default 'Africa/Nairobi',
  tax_enabled boolean not null default false,
  tax_rate numeric(6,3) not null default 0,
  tax_label text not null default 'VAT',
  receipt_prefix text not null default 'SDC',
  receipt_footer text default 'Thank you for choosing Sensei Digital Cyber Cafe.',
  logo_url text,
  -- Operational defaults
  low_stock_threshold numeric(14,3) not null default 5,
  allow_negative_stock boolean not null default false,
  session_timeout_minutes integer not null default 720,
  pending_sale_expiry_minutes integer not null default 30,
  max_discount_percent_cashier numeric(6,3) not null default 5,
  max_discount_percent_manager numeric(6,3) not null default 25,
  require_expense_approval_above numeric(12,2) not null default 2000,
  mpesa_enabled boolean not null default false,
  mpesa_shortcode text,
  mpesa_environment text not null default 'sandbox'
    check (mpesa_environment in ('sandbox', 'production')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint business_settings_singleton check (id),
  constraint business_settings_currency_check check (currency = 'KES'),
  constraint business_settings_timezone_check check (timezone = 'Africa/Nairobi'),
  constraint business_settings_tax_disabled check (tax_enabled = false and tax_rate = 0)
);

comment on table public.business_settings is
  'Singleton row (id = true) holding business identity and operational defaults.';

drop trigger if exists trg_business_settings_updated_at on public.business_settings;
create trigger trg_business_settings_updated_at
  before update on public.business_settings
  for each row execute function public.set_updated_at();

insert into public.business_settings (id)
values (true)
on conflict (id) do nothing;

-- Business local time helpers ----------------------------------------------------
create or replace function public.business_timezone()
returns text
language sql
stable
as $$
  select coalesce(
    (select timezone from public.business_settings where id),
    'Africa/Nairobi'
  )
$$;

create or replace function public.local_date(p_ts timestamptz default now())
returns date
language sql
stable
as $$
  select (p_ts at time zone public.business_timezone())::date
$$;

create or replace function public.local_now()
returns timestamp
language sql
stable
as $$
  select (now() at time zone public.business_timezone())
$$;

create table if not exists public.system_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  description text,
  is_secret boolean not null default false,
  category text not null default 'general',
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.system_settings is
  'Key/value operational switches that do not belong in business_settings.';

drop trigger if exists trg_system_settings_updated_at on public.system_settings;
create trigger trg_system_settings_updated_at
  before update on public.system_settings
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Profiles — 1:1 with auth.users
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  email text,
  phone text,
  role public.app_role not null default 'employee',
  status public.account_status not null default 'active',
  avatar_url text,
  must_change_password boolean not null default false,
  last_seen_at timestamptz,
  last_login_at timestamptz,
  created_by uuid,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_full_name_len check (char_length(full_name) <= 120),
  constraint profiles_phone_len check (phone is null or char_length(phone) between 7 and 20)
);

comment on table public.profiles is
  'Application profile for every Supabase Auth user. Role defaults to employee; '
  'privileged roles are only assignable through secure owner-controlled functions.';

create index if not exists idx_profiles_role on public.profiles (role);
create index if not exists idx_profiles_status on public.profiles (status);
create unique index if not exists uq_profiles_email_lower on public.profiles (lower(email))
  where email is not null;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. Audit logs (append-only)
-- -----------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id bigserial primary key,
  actor_id uuid,
  actor_role public.app_role,
  actor_email text,
  action text not null,
  entity_type text not null,
  entity_id text,
  description text,
  before_state jsonb,
  after_state jsonb,
  metadata jsonb not null default '{}'::jsonb,
  ip_address inet,
  user_agent text,
  created_at timestamptz not null default now()
);

comment on table public.audit_logs is
  'Append-only security and business audit trail. No UPDATE or DELETE is ever permitted.';

create index if not exists idx_audit_logs_created_at on public.audit_logs (created_at desc);
create index if not exists idx_audit_logs_entity on public.audit_logs (entity_type, entity_id);
create index if not exists idx_audit_logs_actor on public.audit_logs (actor_id);

-- Append-only enforcement.
create or replace function public.prevent_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Table %.% is append-only; % is not permitted',
    tg_table_schema, tg_table_name, tg_op
    using errcode = 'restrict_violation';
end
$$;

drop trigger if exists trg_audit_logs_no_update on public.audit_logs;
create trigger trg_audit_logs_no_update
  before update or delete on public.audit_logs
  for each row execute function public.prevent_mutation();

-- Write helper. Safe to call from any SECURITY DEFINER business function.
create or replace function public.write_audit_log(
  p_action text,
  p_entity_type text,
  p_entity_id text default null,
  p_description text default null,
  p_before jsonb default null,
  p_after jsonb default null,
  p_metadata jsonb default '{}'::jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id bigint;
  v_uid uuid := auth.uid();
  v_role public.app_role;
  v_email text;
begin
  select p.role, p.email into v_role, v_email from public.profiles p where p.id = v_uid;

  insert into public.audit_logs (
    actor_id, actor_role, actor_email, action, entity_type, entity_id,
    description, before_state, after_state, metadata
  )
  values (
    v_uid, v_role, v_email, p_action, p_entity_type, p_entity_id,
    p_description, p_before, p_after, coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_id;

  return v_id;
end
$$;

-- -----------------------------------------------------------------------------
-- 7. Role foundation and permission helpers
-- -----------------------------------------------------------------------------

-- Role ordinal for hierarchy comparisons (higher = more privileged).
create or replace function public.role_rank(p_role public.app_role)
returns integer
language sql
immutable
as $$
  select case p_role
    when 'owner' then 50
    when 'admin' then 40
    when 'manager' then 30
    when 'cashier' then 20
    when 'employee' then 10
  end
$$;

-- The authenticated user's profile id (nullable when unauthenticated).
create or replace function public.current_profile_id()
returns uuid
language sql
stable
as $$
  select auth.uid()
$$;

-- Current role, read through SECURITY DEFINER to avoid RLS recursion on
-- profiles policies. Returns null for anonymous callers.
create or replace function public.current_app_role()
returns public.app_role
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_role public.app_role;
begin
  if auth.uid() is null then
    return null;
  end if;

  select p.role into v_role
  from public.profiles p
  where p.id = auth.uid() and p.status = 'active';

  return v_role;
end
$$;

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(public.current_app_role() = 'owner', false)
$$;

-- True when the caller has an active profile and at least the given role.
create or replace function public.has_min_role(p_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    public.role_rank(public.current_app_role()) >= public.role_rank(p_role),
    false
  )
$$;

-- True when the caller's role is one of the supplied roles.
create or replace function public.has_any_role(p_roles public.app_role[])
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(public.current_app_role() = any (p_roles), false)
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.status = 'active'
  )
$$;

-- Guard used inside SECURITY DEFINER business functions. Fails closed.
create or replace function public.require_role(p_roles public.app_role[], p_action text default 'this action')
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.app_role := public.current_app_role();
begin
  if v_uid is null or v_role is null then
    raise exception 'Authentication required to perform %', p_action
      using errcode = 'insufficient_privilege';
  end if;

  if not (v_role = any (p_roles)) then
    raise exception 'Your role (%) is not permitted to perform %', v_role, p_action
      using errcode = 'insufficient_privilege';
  end if;

  return v_uid;
end
$$;

-- Convenience predicates used throughout RLS policies.
create or replace function public.is_manager_or_above()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.has_min_role('manager')
$$;

create or replace function public.is_admin_or_above()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.has_min_role('admin')
$$;

-- Finance visibility: owner, admin, manager.
create or replace function public.can_view_financials()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.has_any_role(array['owner', 'admin', 'manager']::public.app_role[])
$$;

-- Cashier-level operational access: owner, admin, manager, cashier.
create or replace function public.can_operate_pos()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.has_any_role(array['owner', 'admin', 'manager', 'cashier']::public.app_role[])
$$;

-- -----------------------------------------------------------------------------
-- 8. Profile protection (privilege escalation prevention)
-- -----------------------------------------------------------------------------
create or replace function public.guard_profile_changes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_privileged boolean :=
    coalesce(current_setting('sensei.privileged_operation', true), 'off') = 'on';
  v_owner_count integer;
begin
  if tg_op = 'INSERT' then
    -- New accounts may never self-assign a privileged role.
    if new.role is distinct from 'employee'::public.app_role
       and not v_privileged and not public.is_owner() then
      raise exception 'New accounts must start with the employee role'
        using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if not v_privileged and not public.is_owner() then
      raise exception 'Profiles cannot be deleted directly; deactivate the account instead'
        using errcode = 'insufficient_privilege';
    end if;
    return old;
  end if;

  -- Immutable identity
  if new.id is distinct from old.id then
    raise exception 'Profile id is immutable' using errcode = 'restrict_violation';
  end if;

  -- Role changes ----------------------------------------------------------
  if new.role is distinct from old.role then
    if not v_privileged then
      raise exception 'Role changes must be performed through the secure role administration function'
        using errcode = 'insufficient_privilege';
    end if;

    -- Never allow the owner account to be demoted, and never leave the
    -- business without an active owner.
    if old.role = 'owner' then
      raise exception 'The owner account role cannot be changed'
        using errcode = 'insufficient_privilege';
    end if;
    -- Promotion to owner is only reachable through bootstrap_owner() or a
    -- deliberate ownership transfer, both of which set the privileged flag.
    if new.role = 'owner' and old.role <> 'owner' and not v_privileged then
      raise exception 'Ownership can only be transferred by the current owner'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  -- Status changes --------------------------------------------------------
  if new.status is distinct from old.status then
    if new.id = v_actor and new.status <> 'active' then
      raise exception 'You cannot suspend or deactivate your own account'
        using errcode = 'insufficient_privilege';
    end if;
    if old.role = 'owner' then
      raise exception 'The owner account cannot be suspended or deactivated'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  -- Keep at least one active owner ----------------------------------------
  if old.role = 'owner' and (new.role <> 'owner' or new.status <> 'active') then
    select count(*) into v_owner_count
    from public.profiles p
    where p.role = 'owner' and p.status = 'active' and p.id <> old.id;

    if v_owner_count = 0 then
      raise exception 'The business must retain at least one active owner account'
        using errcode = 'restrict_violation';
    end if;
  end if;

  return new;
end
$$;

drop trigger if exists trg_profiles_guard on public.profiles;
create trigger trg_profiles_guard
  before insert or update or delete on public.profiles
  for each row execute function public.guard_profile_changes();

-- -----------------------------------------------------------------------------
-- 9. Auth provisioning: create a profile for every new Supabase Auth user
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_full_name text;
  v_phone text;
begin
  v_full_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    split_part(coalesce(new.email, 'staff'), '@', 1)
  );
  v_phone := nullif(trim(coalesce(new.raw_user_meta_data ->> 'phone', new.phone)), '');

  insert into public.profiles (id, full_name, email, phone, role, status)
  values (
    new.id,
    left(v_full_name, 120),
    new.email,
    v_phone,
    -- Registration never grants privilege. Promotion is an owner action.
    'employee',
    'active'
  )
  on conflict (id) do nothing;

  return new;
end
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Keep the mirrored email in sync when Supabase Auth changes it.
create or replace function public.handle_auth_user_updated()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.email is distinct from old.email and new.email is not null then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end
$$;

drop trigger if exists on_auth_user_updated on auth.users;
create trigger on_auth_user_updated
  after update of email on auth.users
  for each row execute function public.handle_auth_user_updated();

-- -----------------------------------------------------------------------------
-- 10. Document numbering (atomic, gap-free per period)
-- -----------------------------------------------------------------------------
create table if not exists public.document_counters (
  doc_type text not null,
  period text not null,
  last_value bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (doc_type, period)
);

comment on table public.document_counters is
  'Atomic counters backing human-readable document numbers (receipts, sales, jobs, POs).';

-- Allocates the next number for a document type. Uses a single atomic upsert
-- so concurrent checkouts can never collide. Callers must be inside the same
-- transaction that persists the document.
create or replace function public.next_document_number(
  p_doc_type text,
  p_prefix text default null,
  p_period text default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_period text := coalesce(p_period, to_char(public.local_date(), 'YYYY'));
  v_prefix text := coalesce(p_prefix, upper(p_doc_type));
  v_value bigint;
begin
  insert into public.document_counters (doc_type, period, last_value)
  values (p_doc_type, v_period, 1)
  on conflict (doc_type, period)
    do update set last_value = public.document_counters.last_value + 1,
                  updated_at = now()
  returning last_value into v_value;

  return format('%s-%s-%s', v_prefix, v_period, lpad(v_value::text, 6, '0'));
end
$$;

-- -----------------------------------------------------------------------------
-- 11. RLS enablement (policies are added in migrations 6 and 11)
-- -----------------------------------------------------------------------------
alter table public.business_settings enable row level security;
alter table public.system_settings enable row level security;
alter table public.profiles enable row level security;
alter table public.audit_logs enable row level security;
alter table public.document_counters enable row level security;

-- Baseline policies that are safe to define now and completed later.
drop policy if exists profiles_select_self on public.profiles;
create policy profiles_select_self on public.profiles
  for select to authenticated
  using (id = auth.uid());

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists business_settings_select_staff on public.business_settings;
create policy business_settings_select_staff on public.business_settings
  for select to authenticated
  using (public.is_staff());


-- =============================================================================
-- 202611280002_inventory_and_suppliers.sql
-- =============================================================================
-- =============================================================================
-- 202611280002_inventory_and_suppliers.sql
-- -----------------------------------------------------------------------------
-- Inventory catalogue, stock ledger, stocktaking and the purchasing chain.
--
-- Design rules enforced here:
--   * products.stock_quantity is a DERIVED cache. The stock_movements table is
--     the ledger of record and every quantity change must pass through the
--     SECURITY DEFINER functions in 202611280007_inventory_functions.sql.
--   * A purchase order NEVER increases stock. Only goods receipts do.
--   * Money is NUMERIC(12,2); quantities are NUMERIC(14,3).
--   * Movement rows are append-only and idempotent via idempotency_key.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enumerated types
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'stock_movement_type' and n.nspname = 'public') then
    create type public.stock_movement_type as enum (
      'opening_stock',      -- initial stock when the business adopts the system
      'purchase_receipt',   -- goods received from a supplier
      'sale',               -- sold through the POS
      'sale_reversal',      -- sale cancelled/refunded, stock returned
      'adjustment_in',      -- manual positive adjustment (counted surplus)
      'adjustment_out',     -- manual negative adjustment (counted shortage)
      'damage',             -- damaged / unsellable
      'customer_return',    -- customer returned goods to stock
      'purchase_return',    -- goods returned to supplier
      'transfer_in',
      'transfer_out'
    );
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'purchase_order_status' and n.nspname = 'public') then
    create type public.purchase_order_status as enum (
      'draft', 'submitted', 'partially_received', 'received', 'cancelled', 'closed'
    );
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'stock_count_status' and n.nspname = 'public') then
    create type public.stock_count_status as enum ('draft', 'in_progress', 'completed', 'cancelled');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'goods_receipt_status' and n.nspname = 'public') then
    create type public.goods_receipt_status as enum ('draft', 'posted', 'cancelled');
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Categories and units
-- -----------------------------------------------------------------------------
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null,
  description text,
  parent_id uuid references public.categories (id) on delete set null,
  applies_to text not null default 'both' check (applies_to in ('product', 'service', 'both')),
  colour text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_categories_slug on public.categories (lower(slug));
create index if not exists idx_categories_active on public.categories (is_active, sort_order);

drop trigger if exists trg_categories_updated_at on public.categories;
create trigger trg_categories_updated_at
  before update on public.categories
  for each row execute function public.set_updated_at();

create table if not exists public.units (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  allows_fraction boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_units_code on public.units (lower(code));

-- -----------------------------------------------------------------------------
-- 3. Products
-- -----------------------------------------------------------------------------
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  sku text not null,
  name text not null,
  description text,
  category_id uuid references public.categories (id) on delete set null,
  unit_id uuid references public.units (id) on delete set null,
  image_url text,
  cost_price numeric(12,2) not null default 0 check (cost_price >= 0),
  retail_price numeric(12,2) not null default 0 check (retail_price >= 0),
  wholesale_price numeric(12,2) check (wholesale_price is null or wholesale_price >= 0),
  stock_quantity numeric(14,3) not null default 0,
  reserved_quantity numeric(14,3) not null default 0 check (reserved_quantity >= 0),
  reorder_level numeric(14,3) not null default 5 check (reorder_level >= 0),
  track_stock boolean not null default true,
  is_active boolean not null default true,
  is_sellable boolean not null default true,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_sku_not_blank check (char_length(trim(sku)) > 0),
  constraint products_name_not_blank check (char_length(trim(name)) > 0),
  constraint products_prices_sane check (retail_price >= 0 and cost_price >= 0)
);

create unique index if not exists uq_products_sku on public.products (lower(sku));
create index if not exists idx_products_category on public.products (category_id);
create index if not exists idx_products_active on public.products (is_active);
create index if not exists idx_products_name on public.products (lower(name));
create index if not exists idx_products_low_stock on public.products (stock_quantity, reorder_level)
  where track_stock and is_active;

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

comment on table public.products is
  'Sellable catalogue items. stock_quantity/reserved_quantity are caches maintained '
  'exclusively by the inventory ledger functions; direct writes are blocked by trigger.';

-- Derived status helper used by POS, reports and dashboards.
create or replace function public.product_stock_status(
  p_stock numeric,
  p_reorder numeric,
  p_track boolean
)
returns text
language sql
immutable
as $$
  select case
    when not coalesce(p_track, true) then 'untracked'
    when coalesce(p_stock, 0) <= 0 then 'out_of_stock'
    when coalesce(p_stock, 0) <= coalesce(p_reorder, 0) then 'low_stock'
    else 'in_stock'
  end
$$;

-- -----------------------------------------------------------------------------
-- 4. Barcodes (multiple per product)
-- -----------------------------------------------------------------------------
create table if not exists public.product_barcodes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  barcode text not null,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  constraint product_barcodes_not_blank check (char_length(trim(barcode)) > 0)
);

create unique index if not exists uq_product_barcodes_value on public.product_barcodes (barcode);
create index if not exists idx_product_barcodes_product on public.product_barcodes (product_id);
create unique index if not exists uq_product_barcodes_primary
  on public.product_barcodes (product_id) where is_primary;

-- -----------------------------------------------------------------------------
-- 5. Stock movement ledger
-- -----------------------------------------------------------------------------
create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete restrict,
  movement_type public.stock_movement_type not null,
  quantity_delta numeric(14,3) not null check (quantity_delta <> 0),
  quantity_before numeric(14,3) not null,
  quantity_after numeric(14,3) not null,
  unit_cost numeric(12,2),
  total_cost numeric(12,2) generated always as (
    case when unit_cost is null then null
         else public.round_money(abs(quantity_delta) * unit_cost) end
  ) stored,
  reference_type text,
  reference_id uuid,
  reason text,
  notes text,
  performed_by uuid,
  idempotency_key text,
  created_at timestamptz not null default now(),
  constraint stock_movements_math check (
    public.round_money(quantity_before + quantity_delta) = public.round_money(quantity_after)
  )
);

create unique index if not exists uq_stock_movements_idempotency
  on public.stock_movements (idempotency_key) where idempotency_key is not null;
create index if not exists idx_stock_movements_product on public.stock_movements (product_id, created_at desc);
create index if not exists idx_stock_movements_created on public.stock_movements (created_at desc);
create index if not exists idx_stock_movements_reference on public.stock_movements (reference_type, reference_id);

drop trigger if exists trg_stock_movements_append_only on public.stock_movements;
create trigger trg_stock_movements_append_only
  before update or delete on public.stock_movements
  for each row execute function public.prevent_mutation();

comment on table public.stock_movements is
  'Append-only stock ledger. Every quantity change to products must create one row.';

-- -----------------------------------------------------------------------------
-- 6. Stocktaking
-- -----------------------------------------------------------------------------
create table if not exists public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  count_number text not null,
  status public.stock_count_status not null default 'draft',
  notes text,
  started_by uuid,
  completed_by uuid,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  total_variance_value numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_stock_counts_number on public.stock_counts (count_number);
create index if not exists idx_stock_counts_status on public.stock_counts (status);

drop trigger if exists trg_stock_counts_updated_at on public.stock_counts;
create trigger trg_stock_counts_updated_at
  before update on public.stock_counts
  for each row execute function public.set_updated_at();

create table if not exists public.stock_count_items (
  id uuid primary key default gen_random_uuid(),
  stock_count_id uuid not null references public.stock_counts (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete restrict,
  system_quantity numeric(14,3) not null,
  counted_quantity numeric(14,3),
  variance numeric(14,3) generated always as (coalesce(counted_quantity, system_quantity) - system_quantity) stored,
  unit_cost numeric(12,2),
  variance_value numeric(12,2),
  adjustment_movement_id uuid references public.stock_movements (id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  unique (stock_count_id, product_id)
);

create index if not exists idx_stock_count_items_count on public.stock_count_items (stock_count_id);

-- -----------------------------------------------------------------------------
-- 7. Suppliers
-- -----------------------------------------------------------------------------
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  supplier_code text not null,
  name text not null,
  contact_name text,
  phone text,
  email text,
  address text,
  city text,
  kra_pin text,
  payment_terms_days integer not null default 0 check (payment_terms_days >= 0),
  credit_limit numeric(12,2) not null default 0 check (credit_limit >= 0),
  opening_balance numeric(12,2) not null default 0,
  balance numeric(12,2) not null default 0,
  is_active boolean not null default true,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint suppliers_name_not_blank check (char_length(trim(name)) > 0)
);

create unique index if not exists uq_suppliers_code on public.suppliers (lower(supplier_code));
create index if not exists idx_suppliers_active on public.suppliers (is_active);
create index if not exists idx_suppliers_name on public.suppliers (lower(name));

drop trigger if exists trg_suppliers_updated_at on public.suppliers;
create trigger trg_suppliers_updated_at
  before update on public.suppliers
  for each row execute function public.set_updated_at();

comment on column public.suppliers.balance is
  'Amount owed to the supplier. Maintained by purchasing/payment functions only.';

-- -----------------------------------------------------------------------------
-- 8. Purchase orders
-- -----------------------------------------------------------------------------
create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_number text not null,
  supplier_id uuid not null references public.suppliers (id) on delete restrict,
  status public.purchase_order_status not null default 'draft',
  order_date date not null default public.local_date(),
  expected_date date,
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  discount_total numeric(12,2) not null default 0 check (discount_total >= 0),
  total numeric(12,2) not null default 0 check (total >= 0),
  amount_paid numeric(12,2) not null default 0 check (amount_paid >= 0),
  balance numeric(12,2) not null default 0,
  notes text,
  created_by uuid,
  approved_by uuid,
  approved_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_purchase_orders_number on public.purchase_orders (po_number);
create index if not exists idx_purchase_orders_supplier on public.purchase_orders (supplier_id, created_at desc);
create index if not exists idx_purchase_orders_status on public.purchase_orders (status);

drop trigger if exists trg_purchase_orders_updated_at on public.purchase_orders;
create trigger trg_purchase_orders_updated_at
  before update on public.purchase_orders
  for each row execute function public.set_updated_at();

create table if not exists public.purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references public.purchase_orders (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete restrict,
  description text,
  quantity_ordered numeric(14,3) not null check (quantity_ordered > 0),
  quantity_received numeric(14,3) not null default 0 check (quantity_received >= 0),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  discount_amount numeric(12,2) not null default 0 check (discount_amount >= 0),
  line_total numeric(12,2) generated always as (
    public.round_money(quantity_ordered * unit_cost - discount_amount)
  ) stored,
  created_at timestamptz not null default now(),
  constraint purchase_order_items_received_le_ordered check (quantity_received <= quantity_ordered)
);

create index if not exists idx_purchase_order_items_po on public.purchase_order_items (purchase_order_id);
create index if not exists idx_purchase_order_items_product on public.purchase_order_items (product_id);

-- -----------------------------------------------------------------------------
-- 9. Goods received notes
-- -----------------------------------------------------------------------------
create table if not exists public.goods_receipts (
  id uuid primary key default gen_random_uuid(),
  grn_number text not null,
  purchase_order_id uuid references public.purchase_orders (id) on delete restrict,
  supplier_id uuid not null references public.suppliers (id) on delete restrict,
  status public.goods_receipt_status not null default 'draft',
  received_date date not null default public.local_date(),
  invoice_number text,
  invoice_date date,
  total_cost numeric(12,2) not null default 0 check (total_cost >= 0),
  notes text,
  received_by uuid,
  posted_by uuid,
  posted_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_goods_receipts_number on public.goods_receipts (grn_number);
create index if not exists idx_goods_receipts_po on public.goods_receipts (purchase_order_id);
create index if not exists idx_goods_receipts_supplier on public.goods_receipts (supplier_id, received_date desc);

drop trigger if exists trg_goods_receipts_updated_at on public.goods_receipts;
create trigger trg_goods_receipts_updated_at
  before update on public.goods_receipts
  for each row execute function public.set_updated_at();

create table if not exists public.goods_receipt_items (
  id uuid primary key default gen_random_uuid(),
  goods_receipt_id uuid not null references public.goods_receipts (id) on delete cascade,
  purchase_order_item_id uuid references public.purchase_order_items (id) on delete set null,
  product_id uuid not null references public.products (id) on delete restrict,
  quantity_received numeric(14,3) not null check (quantity_received > 0),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  line_total numeric(12,2) generated always as (public.round_money(quantity_received * unit_cost)) stored,
  stock_movement_id uuid references public.stock_movements (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_goods_receipt_items_grn on public.goods_receipt_items (goods_receipt_id);
create index if not exists idx_goods_receipt_items_product on public.goods_receipt_items (product_id);

-- -----------------------------------------------------------------------------
-- 10. Supplier payments (declared here so inventory reporting can reference it;
--     ledger posting lives in 202611280010_accounting_functions.sql)
-- -----------------------------------------------------------------------------
create table if not exists public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  payment_number text not null,
  supplier_id uuid not null references public.suppliers (id) on delete restrict,
  purchase_order_id uuid references public.purchase_orders (id) on delete set null,
  amount numeric(12,2) not null check (amount > 0),
  payment_method text not null check (payment_method in ('cash', 'mpesa', 'card', 'bank_transfer', 'cheque')),
  reference text,
  paid_at timestamptz not null default now(),
  recorded_by uuid,
  notes text,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_supplier_payments_number on public.supplier_payments (payment_number);
create index if not exists idx_supplier_payments_supplier on public.supplier_payments (supplier_id, paid_at desc);

-- -----------------------------------------------------------------------------
-- 11. RLS enablement and baseline read policies
-- -----------------------------------------------------------------------------
alter table public.categories enable row level security;
alter table public.units enable row level security;
alter table public.products enable row level security;
alter table public.product_barcodes enable row level security;
alter table public.stock_movements enable row level security;
alter table public.stock_counts enable row level security;
alter table public.stock_count_items enable row level security;
alter table public.suppliers enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;
alter table public.goods_receipts enable row level security;
alter table public.goods_receipt_items enable row level security;
alter table public.supplier_payments enable row level security;

drop policy if exists categories_read on public.categories;
create policy categories_read on public.categories
  for select to authenticated using (public.is_staff());

drop policy if exists units_read on public.units;
create policy units_read on public.units
  for select to authenticated using (public.is_staff());

drop policy if exists products_read on public.products;
create policy products_read on public.products
  for select to authenticated using (public.is_staff());

drop policy if exists product_barcodes_read on public.product_barcodes;
create policy product_barcodes_read on public.product_barcodes
  for select to authenticated using (public.is_staff());

drop policy if exists stock_movements_read on public.stock_movements;
create policy stock_movements_read on public.stock_movements
  for select to authenticated using (public.is_staff());

drop policy if exists stock_counts_read on public.stock_counts;
create policy stock_counts_read on public.stock_counts
  for select to authenticated using (public.is_staff());

drop policy if exists stock_count_items_read on public.stock_count_items;
create policy stock_count_items_read on public.stock_count_items
  for select to authenticated using (public.is_staff());

drop policy if exists suppliers_read on public.suppliers;
create policy suppliers_read on public.suppliers
  for select to authenticated using (public.is_staff());

drop policy if exists purchase_orders_read on public.purchase_orders;
create policy purchase_orders_read on public.purchase_orders
  for select to authenticated using (public.is_staff());

drop policy if exists purchase_order_items_read on public.purchase_order_items;
create policy purchase_order_items_read on public.purchase_order_items
  for select to authenticated using (public.is_staff());

drop policy if exists goods_receipts_read on public.goods_receipts;
create policy goods_receipts_read on public.goods_receipts
  for select to authenticated using (public.is_staff());

drop policy if exists goods_receipt_items_read on public.goods_receipt_items;
create policy goods_receipt_items_read on public.goods_receipt_items
  for select to authenticated using (public.is_staff());

drop policy if exists supplier_payments_read on public.supplier_payments;
create policy supplier_payments_read on public.supplier_payments
  for select to authenticated using (public.can_view_financials());

-- -----------------------------------------------------------------------------
-- 12. Reference data
-- -----------------------------------------------------------------------------
insert into public.units (code, name, allows_fraction) values
  ('pcs', 'Pieces', false),
  ('ream', 'Ream (500 sheets)', false),
  ('rim', 'Rim', false),
  ('box', 'Box', false),
  ('pack', 'Pack', false),
  ('dozen', 'Dozen', false),
  ('kg', 'Kilogram', true),
  ('litre', 'Litre', true),
  ('page', 'Page', false),
  ('hour', 'Hour', true),
  ('minute', 'Minute', true),
  ('job', 'Job', false)
on conflict do nothing;

insert into public.categories (name, slug, applies_to, sort_order) values
  ('Stationery', 'stationery', 'product', 10),
  ('Printing & Photocopy', 'printing', 'both', 20),
  ('Computer Accessories', 'computer-accessories', 'product', 30),
  ('Airtime & Scratch Cards', 'airtime', 'product', 40),
  ('Lamination & Binding', 'lamination-binding', 'both', 50),
  ('Photography', 'photography', 'service', 60),
  ('Internet & Online Services', 'internet-services', 'service', 70),
  ('Refreshments', 'refreshments', 'product', 80),
  ('Other', 'other', 'both', 999)
on conflict do nothing;


-- =============================================================================
-- 202611280003_sales_and_payments.sql
-- =============================================================================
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


-- =============================================================================
-- 202611280004_services_and_operations.sql
-- =============================================================================
-- =============================================================================
-- 202611280004_services_and_operations.sql
-- -----------------------------------------------------------------------------
-- Cyber service catalogue, job management, employees, shifts, attendance,
-- workstations and internet session billing.
--
-- Operational notes:
--   * Services are priced by method (per page / minute / hour / job / unit) or a
--     custom quotation. Printing supports BW/colour, copies, paper size, duplex.
--   * A service job can be converted into a POS sale item (sale_items.service_id).
--   * Workstations record sessions only. Remote locking of Windows machines
--     requires a separate workstation agent and is explicitly out of scope.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enumerated types
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'pricing_method' and n.nspname = 'public') then
    create type public.pricing_method as enum ('per_page', 'per_document', 'per_minute', 'per_hour', 'per_job', 'per_unit', 'quotation');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'job_status' and n.nspname = 'public') then
    create type public.job_status as enum ('received', 'in_progress', 'waiting', 'completed', 'cancelled');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'job_payment_status' and n.nspname = 'public') then
    create type public.job_payment_status as enum ('unpaid', 'partial', 'paid');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'print_colour_mode' and n.nspname = 'public') then
    create type public.print_colour_mode as enum ('black_white', 'colour');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'workstation_status' and n.nspname = 'public') then
    create type public.workstation_status as enum ('available', 'in_use', 'maintenance', 'offline');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'attendance_status' and n.nspname = 'public') then
    create type public.attendance_status as enum ('present', 'late', 'absent', 'half_day', 'leave', 'holiday');
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Services
-- -----------------------------------------------------------------------------
create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  service_code text not null,
  name text not null,
  description text,
  category_id uuid references public.categories (id) on delete set null,
  pricing_method public.pricing_method not null default 'per_job',
  unit_price numeric(12,2) not null default 0 check (unit_price >= 0),
  minimum_charge numeric(12,2) not null default 0 check (minimum_charge >= 0),
  -- Printing specific
  supports_print_options boolean not null default false,
  color_price numeric(12,2) check (color_price is null or color_price >= 0),
  bw_price numeric(12,2) check (bw_price is null or bw_price >= 0),
  duplex_surcharge numeric(12,2) not null default 0 check (duplex_surcharge >= 0),
  requires_assignment boolean not null default false,
  estimated_minutes integer,
  is_active boolean not null default true,
  is_sellable boolean not null default true,
  sort_order integer not null default 0,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint services_name_not_blank check (char_length(trim(name)) > 0)
);

create unique index if not exists uq_services_code on public.services (lower(service_code));
create index if not exists idx_services_active on public.services (is_active, sort_order);
create index if not exists idx_services_category on public.services (category_id);

drop trigger if exists trg_services_updated_at on public.services;
create trigger trg_services_updated_at
  before update on public.services
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. Employees
-- -----------------------------------------------------------------------------
create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles (id) on delete set null,
  employee_number text not null,
  full_name text not null,
  job_title text,
  department text,
  phone text,
  email text,
  national_id text,
  kra_pin text,
  nssf_number text,
  shif_number text,
  hire_date date not null default public.local_date(),
  contract_type text not null default 'permanent'
    check (contract_type in ('permanent', 'contract', 'casual', 'intern', 'probation')),
  basic_salary numeric(12,2) not null default 0 check (basic_salary >= 0),
  is_active boolean not null default true,
  terminated_at date,
  termination_reason text,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employees_name_not_blank check (char_length(trim(full_name)) > 0)
);

create unique index if not exists uq_employees_number on public.employees (lower(employee_number));
create unique index if not exists uq_employees_profile on public.employees (profile_id)
  where profile_id is not null;
create index if not exists idx_employees_active on public.employees (is_active);

drop trigger if exists trg_employees_updated_at on public.employees;
create trigger trg_employees_updated_at
  before update on public.employees
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Service jobs
-- -----------------------------------------------------------------------------
create table if not exists public.service_jobs (
  id uuid primary key default gen_random_uuid(),
  job_number text not null,
  customer_id uuid references public.customers (id) on delete set null,
  customer_name text,
  customer_phone text,
  service_id uuid references public.services (id) on delete set null,
  service_name text not null,
  description text,
  status public.job_status not null default 'received',
  payment_status public.job_payment_status not null default 'unpaid',
  -- Quantity inputs (pages / copies / minutes / units)
  quantity numeric(14,3) not null default 1 check (quantity > 0),
  unit_price numeric(12,2) not null default 0 check (unit_price >= 0),
  pages integer check (pages is null or pages > 0),
  copies integer not null default 1 check (copies > 0),
  paper_size text not null default 'A4' check (paper_size in ('A4', 'A3', 'A5', 'Legal', 'Letter', 'Other')),
  colour_mode public.print_colour_mode,
  duplex boolean not null default false,
  quoted_total numeric(12,2) not null default 0 check (quoted_total >= 0),
  final_total numeric(12,2) not null default 0 check (final_total >= 0),
  amount_paid numeric(12,2) not null default 0 check (amount_paid >= 0),
  sale_id uuid references public.sales (id) on delete set null,
  assigned_to uuid,
  received_by uuid,
  received_at timestamptz not null default now(),
  expected_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_service_jobs_number on public.service_jobs (job_number);
create index if not exists idx_service_jobs_status on public.service_jobs (status, created_at desc);
create index if not exists idx_service_jobs_assigned on public.service_jobs (assigned_to, status);
create index if not exists idx_service_jobs_customer on public.service_jobs (customer_id);
create index if not exists idx_service_jobs_created on public.service_jobs (created_at desc);

drop trigger if exists trg_service_jobs_updated_at on public.service_jobs;
create trigger trg_service_jobs_updated_at
  before update on public.service_jobs
  for each row execute function public.set_updated_at();

create table if not exists public.service_job_items (
  id uuid primary key default gen_random_uuid(),
  service_job_id uuid not null references public.service_jobs (id) on delete cascade,
  description text not null,
  quantity numeric(14,3) not null check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  line_total numeric(12,2) generated always as (public.round_money(quantity * unit_price)) stored,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_service_job_items_job on public.service_job_items (service_job_id);

create table if not exists public.job_status_history (
  id uuid primary key default gen_random_uuid(),
  service_job_id uuid not null references public.service_jobs (id) on delete cascade,
  from_status public.job_status,
  to_status public.job_status not null,
  changed_by uuid,
  assigned_to uuid,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_job_status_history_job on public.job_status_history (service_job_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 5. Shifts and attendance
-- -----------------------------------------------------------------------------
create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  start_time time not null,
  end_time time not null,
  grace_minutes integer not null default 10 check (grace_minutes >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_shifts_updated_at on public.shifts;
create trigger trg_shifts_updated_at
  before update on public.shifts
  for each row execute function public.set_updated_at();

create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  shift_id uuid references public.shifts (id) on delete set null,
  work_date date not null default public.local_date(),
  clock_in_at timestamptz,
  clock_out_at timestamptz,
  status public.attendance_status not null default 'present',
  minutes_late integer not null default 0 check (minutes_late >= 0),
  hours_worked numeric(6,2) generated always as (
    case when clock_in_at is not null and clock_out_at is not null
      then round(extract(epoch from (clock_out_at - clock_in_at)) / 3600.0, 2)
      else null end
  ) stored,
  notes text,
  recorded_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, work_date)
);

create index if not exists idx_attendance_date on public.attendance (work_date desc);
create index if not exists idx_attendance_employee on public.attendance (employee_id, work_date desc);

drop trigger if exists trg_attendance_updated_at on public.attendance;
create trigger trg_attendance_updated_at
  before update on public.attendance
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. Workstations and internet sessions
-- -----------------------------------------------------------------------------
create table if not exists public.workstations (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  description text,
  status public.workstation_status not null default 'available',
  hourly_rate numeric(12,2) not null default 0 check (hourly_rate >= 0),
  per_minute_rate numeric(12,2) not null default 0 check (per_minute_rate >= 0),
  minimum_minutes integer not null default 0 check (minimum_minutes >= 0),
  location text,
  ip_address text,
  is_active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_workstations_code on public.workstations (lower(code));

drop trigger if exists trg_workstations_updated_at on public.workstations;
create trigger trg_workstations_updated_at
  before update on public.workstations
  for each row execute function public.set_updated_at();

create table if not exists public.workstation_sessions (
  id uuid primary key default gen_random_uuid(),
  workstation_id uuid not null references public.workstations (id) on delete restrict,
  customer_id uuid references public.customers (id) on delete set null,
  customer_name text,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  planned_minutes integer,
  minutes_used numeric(10,2),
  billable_minutes numeric(10,2),
  rate_per_hour numeric(12,2) not null default 0,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  status text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  sale_id uuid references public.sales (id) on delete set null,
  started_by uuid,
  ended_by uuid,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_workstation_sessions_active
  on public.workstation_sessions (workstation_id) where status = 'active';
create index if not exists idx_workstation_sessions_ws on public.workstation_sessions (workstation_id, started_at desc);
create index if not exists idx_workstation_sessions_started on public.workstation_sessions (started_at desc);

drop trigger if exists trg_workstation_sessions_updated_at on public.workstation_sessions;
create trigger trg_workstation_sessions_updated_at
  before update on public.workstation_sessions
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 7. Link sale_items to services (declared in migration 3)
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'sale_items_service_id_fkey' and conrelid = 'public.sale_items'::regclass
  ) then
    alter table public.sale_items
      add constraint sale_items_service_id_fkey
      foreign key (service_id) references public.services (id) on delete set null;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'sale_items_service_job_id_fkey' and conrelid = 'public.sale_items'::regclass
  ) then
    alter table public.sale_items
      add constraint sale_items_service_job_id_fkey
      foreign key (service_job_id) references public.service_jobs (id) on delete set null;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'sales_workstation_session_id_fkey' and conrelid = 'public.sales'::regclass
  ) then
    alter table public.sales
      add constraint sales_workstation_session_id_fkey
      foreign key (workstation_session_id) references public.workstation_sessions (id) on delete set null;
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 8. RLS enablement and baseline read policies
-- -----------------------------------------------------------------------------
alter table public.services enable row level security;
alter table public.employees enable row level security;
alter table public.service_jobs enable row level security;
alter table public.service_job_items enable row level security;
alter table public.job_status_history enable row level security;
alter table public.shifts enable row level security;
alter table public.attendance enable row level security;
alter table public.workstations enable row level security;
alter table public.workstation_sessions enable row level security;

drop policy if exists services_read on public.services;
create policy services_read on public.services
  for select to authenticated using (public.is_staff());

drop policy if exists employees_read on public.employees;
create policy employees_read on public.employees
  for select to authenticated
  using (public.has_min_role('manager') or profile_id = auth.uid());

drop policy if exists service_jobs_read on public.service_jobs;
create policy service_jobs_read on public.service_jobs
  for select to authenticated using (public.is_staff());

drop policy if exists service_job_items_read on public.service_job_items;
create policy service_job_items_read on public.service_job_items
  for select to authenticated using (public.is_staff());

drop policy if exists job_status_history_read on public.job_status_history;
create policy job_status_history_read on public.job_status_history
  for select to authenticated using (public.is_staff());

drop policy if exists shifts_read on public.shifts;
create policy shifts_read on public.shifts
  for select to authenticated using (public.is_staff());

drop policy if exists attendance_read on public.attendance;
create policy attendance_read on public.attendance
  for select to authenticated using (
    public.has_min_role('manager')
    or exists (select 1 from public.employees e
               where e.id = attendance.employee_id and e.profile_id = auth.uid())
  );

drop policy if exists workstations_read on public.workstations;
create policy workstations_read on public.workstations
  for select to authenticated using (public.is_staff());

drop policy if exists workstation_sessions_read on public.workstation_sessions;
create policy workstation_sessions_read on public.workstation_sessions
  for select to authenticated using (public.is_staff());

-- -----------------------------------------------------------------------------
-- 9. Seed the cyber cafe service catalogue
-- -----------------------------------------------------------------------------
insert into public.services
  (service_code, name, description, category_id, pricing_method, unit_price, minimum_charge,
   supports_print_options, bw_price, color_price, requires_assignment, estimated_minutes, sort_order)
select v.service_code, v.name, v.description, c.id, v.pricing_method::public.pricing_method,
       v.unit_price, v.minimum_charge, v.supports_print_options, v.bw_price, v.color_price,
       v.requires_assignment, v.estimated_minutes, v.sort_order
from (values
  ('BW-PRINT', 'Black & White Printing', 'Monochrome document printing', 'printing', 'per_page', 5.00, 5.00, true, 5.00, null::numeric, false, 2, 10),
  ('COLOR-PRINT', 'Colour Printing', 'Full colour document printing', 'printing', 'per_page', 20.00, 20.00, true, 5.00, 20.00, false, 3, 20),
  ('PHOTOCOPY', 'Photocopying', 'Document photocopying (black & white)', 'printing', 'per_page', 3.00, 3.00, true, 3.00, null, false, 2, 30),
  ('SCANNING', 'Scanning', 'Document scanning to PDF or image', 'printing', 'per_page', 10.00, 10.00, false, null, null, false, 3, 40),
  ('TYPING', 'Typing & Document Formatting', 'Typesetting and document formatting', 'printing', 'per_page', 30.00, 50.00, false, null, null, true, 15, 50),
  ('LAMINATING', 'Laminating', 'Document lamination (A4)', 'lamination-binding', 'per_unit', 50.00, 50.00, false, null, null, false, 5, 60),
  ('BINDING', 'Binding', 'Document binding', 'lamination-binding', 'per_unit', 120.00, 120.00, false, null, null, true, 10, 70),
  ('PASSPORT-PHOTO', 'Passport Photos', 'Passport size photograph set', 'photography', 'per_unit', 250.00, 250.00, false, null, null, false, 10, 80),
  ('INTERNET', 'Internet Access (Browsing)', 'Internet browsing session', 'internet-services', 'per_hour', 60.00, 10.00, false, null, null, false, 60, 90),
  ('ONLINE-APP', 'Online Applications', 'eCitizen, KRA, HELB, university and job applications', 'internet-services', 'per_job', 100.00, 100.00, false, null, null, true, 20, 100),
  ('GRAPHIC-DESIGN', 'Graphic Design', 'Posters, cards, banners and logo design', 'photography', 'quotation', 0.00, 0.00, false, null, null, true, 120, 110),
  ('PDF-CONVERT', 'PDF Conversion', 'Convert documents to or from PDF', 'printing', 'per_document', 20.00, 20.00, false, null, null, false, 5, 120),
  ('WORD-CONVERT', 'Word Document Conversion', 'Convert documents to/from Word format', 'printing', 'per_document', 20.00, 20.00, false, null, null, false, 5, 130),
  ('CV-WRITING', 'CV / Cover Letter Writing', 'Professional CV and cover letter preparation', 'internet-services', 'per_job', 300.00, 300.00, false, null, null, true, 45, 140)
) as v(service_code, name, description, category_slug, pricing_method, unit_price, minimum_charge,
       supports_print_options, bw_price, color_price, requires_assignment, estimated_minutes, sort_order)
left join public.categories c on c.slug = v.category_slug
where not exists (select 1 from public.services s where lower(s.service_code) = lower(v.service_code));

insert into public.shifts (name, start_time, end_time, grace_minutes) values
  ('Morning', '08:00', '14:00', 10),
  ('Afternoon', '14:00', '20:00', 10),
  ('Full day', '08:00', '18:00', 15)
on conflict do nothing;


-- =============================================================================
-- 202611280005_finance_and_assets.sql
-- =============================================================================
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


-- =============================================================================
-- 202611280006_notifications_and_security.sql
-- =============================================================================
-- =============================================================================
-- 202611280006_notifications_and_security.sql
-- -----------------------------------------------------------------------------
-- Notification infrastructure (transactional outbox) and the initial
-- completion of row level security across every table created so far.
--
-- Notification architecture:
--   business transaction  ->  notification_events (same DB transaction)
--   worker / edge fn      ->  notifications (per recipient) + delivery logs
--   Expo push             ->  device_tokens
--
-- Guarantees:
--   * An event is created in the SAME transaction as the business change, so a
--     push-provider outage can never lose a notification.
--   * Events carry a dedupe_key with a unique index: retried callbacks/jobs
--     cannot produce duplicate notifications.
--   * Delivery is tracked separately in notification_delivery_logs with retries.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enumerated types
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'notification_category' and n.nspname = 'public') then
    create type public.notification_category as enum (
      'sale_completed', 'mpesa_payment', 'cash_payment', 'card_payment', 'bank_transfer',
      'refund', 'sale_cancelled', 'expense', 'stock_adjustment', 'low_stock', 'out_of_stock',
      'customer_credit', 'employee_activity', 'daily_summary', 'end_of_day',
      'job_update', 'payment_failed', 'system'
    );
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'notification_channel' and n.nspname = 'public') then
    create type public.notification_channel as enum ('in_app', 'push', 'email', 'sms');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'notification_delivery_status' and n.nspname = 'public') then
    create type public.notification_delivery_status as enum ('pending', 'sent', 'delivered', 'failed', 'skipped');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'device_platform' and n.nspname = 'public') then
    create type public.device_platform as enum ('android', 'ios', 'web');
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Device tokens
-- -----------------------------------------------------------------------------
create table if not exists public.device_tokens (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  expo_push_token text not null,
  platform public.device_platform not null default 'android',
  device_name text,
  app_version text,
  is_active boolean not null default true,
  last_seen_at timestamptz not null default now(),
  failure_count integer not null default 0 check (failure_count >= 0),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint device_tokens_expo_format check (
    expo_push_token like 'ExponentPushToken[%' or expo_push_token like 'ExpoPushToken[%'
  )
);

create unique index if not exists uq_device_tokens_token on public.device_tokens (expo_push_token);
create index if not exists idx_device_tokens_profile on public.device_tokens (profile_id, is_active);

drop trigger if exists trg_device_tokens_updated_at on public.device_tokens;
create trigger trg_device_tokens_updated_at
  before update on public.device_tokens
  for each row execute function public.set_updated_at();

comment on table public.device_tokens is
  'Expo push tokens per user device. Tokens that Expo reports as invalid are deactivated, never deleted.';

-- -----------------------------------------------------------------------------
-- 3. Notification events (outbox)
-- -----------------------------------------------------------------------------
create table if not exists public.notification_events (
  id uuid primary key default gen_random_uuid(),
  category public.notification_category not null,
  severity text not null default 'info' check (severity in ('info', 'success', 'warning', 'critical')),
  title text not null,
  body text not null,
  data jsonb not null default '{}'::jsonb,
  reference_type text,
  reference_id uuid,
  -- Routing
  audience text not null default 'owner' check (audience in ('owner', 'admins', 'managers', 'all_staff', 'user')),
  target_profile_id uuid references public.profiles (id) on delete set null,
  -- Amounts copied for the notification body (KES)
  amount numeric(12,2),
  -- Dedupe + processing
  dedupe_key text,
  status text not null default 'pending' check (status in ('pending', 'processing', 'processed', 'failed', 'skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts > 0),
  last_error text,
  processed_at timestamptz,
  scheduled_for timestamptz not null default now(),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_notification_events_dedupe
  on public.notification_events (dedupe_key) where dedupe_key is not null;
create index if not exists idx_notification_events_pending
  on public.notification_events (status, scheduled_for) where status in ('pending', 'failed');
create index if not exists idx_notification_events_category on public.notification_events (category, created_at desc);

drop trigger if exists trg_notification_events_updated_at on public.notification_events;
create trigger trg_notification_events_updated_at
  before update on public.notification_events
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Per-user notifications
-- -----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references public.notification_events (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  category public.notification_category not null,
  severity text not null default 'info' check (severity in ('info', 'success', 'warning', 'critical')),
  title text not null,
  body text not null,
  data jsonb not null default '{}'::jsonb,
  reference_type text,
  reference_id uuid,
  is_read boolean not null default false,
  read_at timestamptz,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

-- One notification per recipient per event.
create unique index if not exists uq_notifications_event_recipient
  on public.notifications (event_id, recipient_id) where event_id is not null;
create index if not exists idx_notifications_recipient
  on public.notifications (recipient_id, is_read, created_at desc);
create index if not exists idx_notifications_created on public.notifications (created_at desc);

comment on table public.notifications is
  'In-app notification inbox. Written by the notification processor, one row per recipient.';

-- -----------------------------------------------------------------------------
-- 5. Notification preferences
-- -----------------------------------------------------------------------------
create table if not exists public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  category public.notification_category not null,
  in_app_enabled boolean not null default true,
  push_enabled boolean not null default true,
  sound_enabled boolean not null default true,
  vibration_enabled boolean not null default true,
  minimum_severity text not null default 'info' check (minimum_severity in ('info', 'success', 'warning', 'critical')),
  quiet_hours_enabled boolean not null default false,
  quiet_hours_start time not null default '22:00',
  quiet_hours_end time not null default '07:00',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (profile_id, category)
);

create index if not exists idx_notification_preferences_profile on public.notification_preferences (profile_id);

drop trigger if exists trg_notification_preferences_updated_at on public.notification_preferences;
create trigger trg_notification_preferences_updated_at
  before update on public.notification_preferences
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. Delivery logs
-- -----------------------------------------------------------------------------
create table if not exists public.notification_delivery_logs (
  id bigserial primary key,
  notification_id uuid references public.notifications (id) on delete cascade,
  event_id uuid references public.notification_events (id) on delete set null,
  device_token_id uuid references public.device_tokens (id) on delete set null,
  profile_id uuid references public.profiles (id) on delete set null,
  channel public.notification_channel not null default 'push',
  status public.notification_delivery_status not null default 'pending',
  provider_message_id text,
  attempt integer not null default 1 check (attempt > 0),
  error_code text,
  error_message text,
  payload jsonb,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_notification_delivery_logs_notification
  on public.notification_delivery_logs (notification_id, created_at desc);
create index if not exists idx_notification_delivery_logs_status
  on public.notification_delivery_logs (status, created_at desc);

-- -----------------------------------------------------------------------------
-- 7. Notification helper functions
-- -----------------------------------------------------------------------------

-- Creates an outbox event. Safe to call from any business function: this is the
-- transactional primitive that keeps notifications durable.
create or replace function public.enqueue_notification_event(
  p_category public.notification_category,
  p_title text,
  p_body text,
  p_data jsonb default '{}'::jsonb,
  p_audience text default 'owner',
  p_target_profile_id uuid default null,
  p_reference_type text default null,
  p_reference_id uuid default null,
  p_severity text default 'info',
  p_amount numeric default null,
  p_dedupe_key text default null,
  p_scheduled_for timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into public.notification_events (
    category, severity, title, body, data, reference_type, reference_id,
    audience, target_profile_id, amount, dedupe_key, scheduled_for, created_by
  )
  values (
    p_category, coalesce(p_severity, 'info'), p_title, p_body,
    coalesce(p_data, '{}'::jsonb), p_reference_type, p_reference_id,
    coalesce(p_audience, 'owner'), p_target_profile_id, p_amount,
    p_dedupe_key, coalesce(p_scheduled_for, now()), auth.uid()
  )
  on conflict (dedupe_key) where dedupe_key is not null do nothing
  returning id into v_id;

  return v_id;
end
$$;

comment on function public.enqueue_notification_event is
  'Transactional outbox write. Returns the new event id, or NULL when the '
  'dedupe_key already exists (retry-safe).';

-- Formats a KES amount for notification bodies.
create or replace function public.format_kes(p_amount numeric)
returns text
language sql
stable
as $$
  select coalesce((select currency_symbol from public.business_settings where id), 'KSh')
         || ' ' || to_char(round(coalesce(p_amount, 0), 2), 'FM999,999,999,990.00')
$$;

-- -----------------------------------------------------------------------------
-- 7b. RLS enablement for notification tables
-- -----------------------------------------------------------------------------
alter table public.device_tokens enable row level security;
alter table public.notification_events enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.notification_delivery_logs enable row level security;

-- -----------------------------------------------------------------------------
-- 8. Role administration (the only sanctioned way to change a role)
-- -----------------------------------------------------------------------------
create or replace function public.set_profile_role(
  p_profile_id uuid,
  p_new_role public.app_role,
  p_reason text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid;
  v_profile public.profiles;
  v_before jsonb;
begin
  v_actor := public.require_role(array['owner']::public.app_role[], 'change user roles');

  select * into v_profile from public.profiles where id = p_profile_id;
  if not found then
    raise exception 'Profile not found' using errcode = 'no_data_found';
  end if;

  if p_profile_id = v_actor then
    raise exception 'You cannot change your own role' using errcode = 'insufficient_privilege';
  end if;

  if p_new_role = 'owner' then
    raise exception 'Ownership transfer must be performed with transfer_ownership()'
      using errcode = 'insufficient_privilege';
  end if;

  v_before := jsonb_build_object('role', v_profile.role, 'status', v_profile.status);

  -- The profile guard only permits role changes flagged as privileged.
  perform set_config('sensei.privileged_operation', 'on', true);

  update public.profiles
  set role = p_new_role, updated_at = now()
  where id = p_profile_id
  returning * into v_profile;

  perform set_config('sensei.privileged_operation', 'off', true);

  perform public.write_audit_log(
    'profile.role_changed', 'profile', p_profile_id::text,
    format('Role changed from %s to %s', v_before ->> 'role', p_new_role),
    v_before,
    jsonb_build_object('role', p_new_role),
    jsonb_build_object('reason', p_reason)
  );

  return v_profile;
end
$$;

-- First-run ownership bootstrap.
--
-- A brand new installation has no owner, and registration always produces an
-- employee. This function promotes exactly one account to owner, once, and is
-- the only path that can create the first owner. After that it fails closed.
create or replace function public.bootstrap_owner(
  p_profile_id uuid,
  p_full_name text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_owner_exists boolean;
begin
  -- Serialise concurrent first-run attempts.
  perform pg_advisory_xact_lock(918273645);

  select exists (
    select 1 from public.profiles where role = 'owner' and status = 'active'
  ) into v_owner_exists;

  if v_owner_exists then
    raise exception 'The business already has an owner account'
      using errcode = 'insufficient_privilege';
  end if;

  if not exists (select 1 from public.profiles where id = p_profile_id) then
    raise exception 'Profile not found' using errcode = 'no_data_found';
  end if;

  perform set_config('sensei.privileged_operation', 'on', true);

  update public.profiles
  set role = 'owner',
      full_name = coalesce(nullif(trim(p_full_name), ''), full_name),
      updated_at = now()
  where id = p_profile_id
  returning * into v_profile;

  perform set_config('sensei.privileged_operation', 'off', true);

  perform public.write_audit_log(
    'profile.owner_bootstrapped', 'profile', p_profile_id::text,
    'Initial owner account provisioned',
    jsonb_build_object('role', 'employee'),
    jsonb_build_object('role', 'owner')
  );

  return v_profile;
end
$$;

create or replace function public.set_profile_status(
  p_profile_id uuid,
  p_new_status public.account_status,
  p_reason text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid;
  v_profile public.profiles;
  v_before jsonb;
begin
  v_actor := public.require_role(array['owner', 'admin']::public.app_role[], 'change account status');

  select * into v_profile from public.profiles where id = p_profile_id;
  if not found then
    raise exception 'Profile not found' using errcode = 'no_data_found';
  end if;

  if p_profile_id = v_actor then
    raise exception 'You cannot change your own account status' using errcode = 'insufficient_privilege';
  end if;

  -- Administrators may not act on the owner or on other administrators.
  if public.current_app_role() = 'admin'
     and public.role_rank(v_profile.role) >= public.role_rank('admin') then
    raise exception 'Administrators cannot modify owner or administrator accounts'
      using errcode = 'insufficient_privilege';
  end if;

  v_before := jsonb_build_object('status', v_profile.status);

  perform set_config('sensei.privileged_operation', 'on', true);

  update public.profiles
  set status = p_new_status, updated_at = now()
  where id = p_profile_id
  returning * into v_profile;

  perform set_config('sensei.privileged_operation', 'off', true);

  perform public.write_audit_log(
    'profile.status_changed', 'profile', p_profile_id::text,
    format('Account status changed from %s to %s', v_before ->> 'status', p_new_status),
    v_before,
    jsonb_build_object('status', p_new_status),
    jsonb_build_object('reason', p_reason)
  );

  return v_profile;
end
$$;

-- -----------------------------------------------------------------------------
-- 9. RLS: core tables (profiles, settings, audit)
-- -----------------------------------------------------------------------------
drop policy if exists profiles_select_self on public.profiles;
create policy profiles_select_self on public.profiles
  for select to authenticated
  using (id = auth.uid());

drop policy if exists profiles_select_managers on public.profiles;
create policy profiles_select_managers on public.profiles
  for select to authenticated
  using (public.has_min_role('manager'));

drop policy if exists profiles_insert_admin on public.profiles;
create policy profiles_insert_admin on public.profiles
  for insert to authenticated
  with check (public.is_admin_or_above() and role <> 'owner');

-- Users may edit only their own non-privileged fields. The trigger blocks role
-- and status changes regardless of the policy.
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists profiles_update_owner on public.profiles;
create policy profiles_update_owner on public.profiles
  for update to authenticated
  using (public.is_owner())
  with check (public.is_owner());

drop policy if exists audit_logs_select_admin on public.audit_logs;
create policy audit_logs_select_admin on public.audit_logs
  for select to authenticated
  using (public.is_admin_or_above());

drop policy if exists audit_logs_insert_staff on public.audit_logs;
create policy audit_logs_insert_staff on public.audit_logs
  for insert to authenticated
  with check (public.is_staff());

drop policy if exists system_settings_select_admin on public.system_settings;
create policy system_settings_select_admin on public.system_settings
  for select to authenticated
  using (public.is_admin_or_above());

drop policy if exists business_settings_update_owner on public.business_settings;
create policy business_settings_update_owner on public.business_settings
  for update to authenticated
  using (public.is_owner())
  with check (public.is_owner());

drop policy if exists document_counters_admin on public.document_counters;
create policy document_counters_admin on public.document_counters
  for select to authenticated
  using (public.is_admin_or_above());

-- -----------------------------------------------------------------------------
-- 10. RLS: notifications
-- -----------------------------------------------------------------------------
drop policy if exists device_tokens_select_own on public.device_tokens;
create policy device_tokens_select_own on public.device_tokens
  for select to authenticated using (profile_id = auth.uid());

drop policy if exists device_tokens_insert_own on public.device_tokens;
create policy device_tokens_insert_own on public.device_tokens
  for insert to authenticated with check (profile_id = auth.uid());

drop policy if exists device_tokens_update_own on public.device_tokens;
create policy device_tokens_update_own on public.device_tokens
  for update to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

drop policy if exists device_tokens_delete_own on public.device_tokens;
create policy device_tokens_delete_own on public.device_tokens
  for delete to authenticated using (profile_id = auth.uid());

-- Notification privacy: recipients only. Owner sees their own inbox, not others'.
drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications
  for select to authenticated using (recipient_id = auth.uid());

drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own on public.notifications
  for update to authenticated
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());

drop policy if exists notification_events_select_admin on public.notification_events;
create policy notification_events_select_admin on public.notification_events
  for select to authenticated using (public.is_admin_or_above());

drop policy if exists notification_preferences_own on public.notification_preferences;
create policy notification_preferences_own on public.notification_preferences
  for all to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

drop policy if exists notification_delivery_logs_select_admin on public.notification_delivery_logs;
create policy notification_delivery_logs_select_admin on public.notification_delivery_logs
  for select to authenticated using (public.is_owner());

-- -----------------------------------------------------------------------------
-- 11. Default preferences for every profile
-- -----------------------------------------------------------------------------
create or replace function public.ensure_default_notification_preferences(p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.notification_preferences (profile_id, category)
  select p_profile_id, c
  from unnest(enum_range(null::public.notification_category)) as c
  on conflict (profile_id, category) do nothing;
end
$$;

create or replace function public.handle_new_profile_preferences()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.ensure_default_notification_preferences(new.id);
  return new;
end
$$;

drop trigger if exists trg_profiles_default_preferences on public.profiles;
create trigger trg_profiles_default_preferences
  after insert on public.profiles
  for each row execute function public.handle_new_profile_preferences();

-- Backfill for any profiles created before this migration.
do $$
declare
  r record;
begin
  for r in select id from public.profiles loop
    perform public.ensure_default_notification_preferences(r.id);
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 12. Realtime publication (owner live monitoring, POS screens)
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array[
      'sales', 'payments', 'payment_attempts', 'notifications', 'notification_events',
      'stock_movements', 'products', 'service_jobs', 'expenses', 'refunds', 'cash_sessions'
    ] loop
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception
        when duplicate_object then null;
        when others then null;
      end;
    end loop;
  end if;
end
$$;


-- =============================================================================
-- 202611280007_inventory_functions.sql
-- =============================================================================
-- =============================================================================
-- 202611280007_inventory_functions.sql
-- -----------------------------------------------------------------------------
-- Atomic inventory operations.
--
-- All quantity changes funnel through apply_stock_movement(), which:
--   1. locks the product row (SELECT ... FOR UPDATE) so concurrent sales cannot
--      oversell,
--   2. validates the resulting balance against business policy,
--   3. writes an append-only stock_movements row with before/after quantities,
--   4. updates the derived products.stock_quantity cache,
--   5. is idempotent when an idempotency key is supplied.
--
-- Direct writes to products.stock_quantity are blocked by trigger, so an
-- operator can never move stock without leaving a ledger trail.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Protection trigger: stock_quantity is owned by the ledger
-- -----------------------------------------------------------------------------
create or replace function public.guard_product_stock()
returns trigger
language plpgsql
as $$
declare
  v_internal boolean :=
    coalesce(current_setting('sensei.stock_operation', true), 'off') = 'on';
begin
  if tg_op = 'INSERT' then
    -- Opening balances must be recorded as stock movements, not seeded silently.
    if coalesce(new.stock_quantity, 0) <> 0 and not v_internal then
      raise exception 'Products must be created with zero stock; use record_opening_stock()'
        using errcode = 'insufficient_privilege';
    end if;
    if coalesce(new.reserved_quantity, 0) <> 0 and not v_internal then
      raise exception 'reserved_quantity cannot be set directly'
        using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.stock_quantity is distinct from old.stock_quantity and not v_internal then
      raise exception 'Stock quantities can only change through inventory movements'
        using errcode = 'insufficient_privilege';
    end if;
    if new.reserved_quantity is distinct from old.reserved_quantity and not v_internal then
      raise exception 'Reserved quantities can only change through reservations'
        using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;

  return new;
end
$$;

drop trigger if exists trg_products_guard_stock on public.products;
create trigger trg_products_guard_stock
  before insert or update of stock_quantity, reserved_quantity on public.products
  for each row execute function public.guard_product_stock();

-- -----------------------------------------------------------------------------
-- 2. Core movement primitive
-- -----------------------------------------------------------------------------
create or replace function public.apply_stock_movement(
  p_product_id uuid,
  p_movement_type public.stock_movement_type,
  p_quantity_delta numeric,
  p_unit_cost numeric default null,
  p_reference_type text default null,
  p_reference_id uuid default null,
  p_reason text default null,
  p_notes text default null,
  p_idempotency_key text default null,
  p_allow_negative boolean default null
)
returns public.stock_movements
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product public.products;
  v_before numeric(14,3);
  v_after numeric(14,3);
  v_allow_negative boolean;
  v_movement public.stock_movements;
  v_existing public.stock_movements;
begin
  if p_quantity_delta is null or p_quantity_delta = 0 then
    raise exception 'Stock movement quantity must be non-zero'
      using errcode = 'check_violation';
  end if;

  -- Idempotency: a repeated key returns the original movement untouched.
  if p_idempotency_key is not null then
    select * into v_existing
    from public.stock_movements
    where idempotency_key = p_idempotency_key;

    if found then
      return v_existing;
    end if;
  end if;

  -- Serialise concurrent movements for this product.
  select * into v_product
  from public.products
  where id = p_product_id
  for update;

  if not found then
    raise exception 'Product % not found', p_product_id using errcode = 'no_data_found';
  end if;

  if not v_product.track_stock then
    raise exception 'Product % (%) does not track stock', v_product.name, v_product.sku
      using errcode = 'check_violation';
  end if;

  v_before := v_product.stock_quantity;
  v_after := public.round_money(v_before + p_quantity_delta);

  v_allow_negative := coalesce(
    p_allow_negative,
    (select allow_negative_stock from public.business_settings where id),
    false
  );

  if v_after < 0 and not v_allow_negative then
    raise exception 'Insufficient stock for % (SKU %): available %, requested %',
      v_product.name, v_product.sku, v_before, abs(p_quantity_delta)
      using errcode = 'check_violation';
  end if;

  insert into public.stock_movements (
    product_id, movement_type, quantity_delta, quantity_before, quantity_after,
    unit_cost, reference_type, reference_id, reason, notes, performed_by, idempotency_key
  )
  values (
    p_product_id, p_movement_type, p_quantity_delta, v_before, v_after,
    coalesce(p_unit_cost, v_product.cost_price), p_reference_type, p_reference_id,
    p_reason, p_notes, auth.uid(), p_idempotency_key
  )
  returning * into v_movement;

  perform set_config('sensei.stock_operation', 'on', true);

  update public.products
  set stock_quantity = v_after,
      -- Track the latest purchase cost as the moving cost basis.
      cost_price = case
        when p_movement_type = 'purchase_receipt' and p_unit_cost is not null and p_unit_cost > 0
          then public.round_money(p_unit_cost)
        else cost_price
      end
  where id = p_product_id;

  perform set_config('sensei.stock_operation', 'off', true);

  return v_movement;
end
$$;

comment on function public.apply_stock_movement is
  'The only sanctioned way to change stock. Locks the product row, enforces the '
  'negative-stock policy, writes the ledger row and refreshes the cached balance.';

-- Convenience: current available (unreserved) quantity.
create or replace function public.available_stock(p_product_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select greatest(coalesce(p.stock_quantity, 0) - coalesce(p.reserved_quantity, 0), 0)
  from public.products p
  where p.id = p_product_id
$$;

-- -----------------------------------------------------------------------------
-- 3. Public stock operations (permission-gated)
-- -----------------------------------------------------------------------------
create or replace function public.stock_in(
  p_product_id uuid,
  p_quantity numeric,
  p_unit_cost numeric default null,
  p_reason text default null,
  p_notes text default null,
  p_idempotency_key text default null
)
returns public.stock_movements
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_movement public.stock_movements;
begin
  v_uid := public.require_role(
    array['owner', 'admin', 'manager', 'cashier']::public.app_role[],
    'record stock in'
  );

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Stock-in quantity must be greater than zero' using errcode = 'check_violation';
  end if;

  v_movement := public.apply_stock_movement(
    p_product_id,
    'adjustment_in',
    p_quantity,
    p_unit_cost,
    'manual_stock_in',
    gen_random_uuid(),
    coalesce(p_reason, 'Manual stock in'),
    p_notes,
    p_idempotency_key
  );

  perform public.write_audit_log(
    'inventory.stock_in', 'product', p_product_id::text,
    format('Stock in: +%s units', p_quantity),
    jsonb_build_object('quantity_before', v_movement.quantity_before),
    jsonb_build_object('quantity_after', v_movement.quantity_after),
    jsonb_build_object('movement_id', v_movement.id, 'by', v_uid)
  );

  return v_movement;
end
$$;

create or replace function public.stock_out(
  p_product_id uuid,
  p_quantity numeric,
  p_movement_type public.stock_movement_type default 'adjustment_out',
  p_reason text default null,
  p_notes text default null,
  p_idempotency_key text default null
)
returns public.stock_movements
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_movement public.stock_movements;
  v_product public.products;
begin
  perform public.require_role(
    array['owner', 'admin', 'manager', 'cashier']::public.app_role[],
    'record stock out'
  );

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Stock-out quantity must be greater than zero' using errcode = 'check_violation';
  end if;

  if p_movement_type not in ('adjustment_out', 'damage', 'purchase_return', 'transfer_out') then
    raise exception 'Invalid stock-out movement type: %', p_movement_type
      using errcode = 'check_violation';
  end if;

  v_movement := public.apply_stock_movement(
    p_product_id,
    p_movement_type,
    -1 * p_quantity,
    null,
    'manual_stock_out',
    gen_random_uuid(),
    coalesce(p_reason, 'Manual stock out'),
    p_notes,
    p_idempotency_key
  );

  select * into v_product from public.products where id = p_product_id;

  perform public.write_audit_log(
    'inventory.' || p_movement_type::text, 'product', p_product_id::text,
    format('%s: -%s units (%s)', p_movement_type, p_quantity, coalesce(p_reason, 'n/a')),
    jsonb_build_object('quantity_before', v_movement.quantity_before),
    jsonb_build_object('quantity_after', v_movement.quantity_after),
    jsonb_build_object('movement_id', v_movement.id)
  );

  -- Low/out-of-stock alert outbox event (deduped per product per day).
  if v_product.track_stock and v_movement.quantity_after <= v_product.reorder_level then
    perform public.enqueue_notification_event(
      p_category => case when v_movement.quantity_after <= 0 then 'out_of_stock' else 'low_stock' end,
      p_title => case when v_movement.quantity_after <= 0 then 'Out of stock' else 'Low stock alert' end,
      p_body => format('%s (SKU %s) is down to %s units (reorder level %s).',
                     v_product.name, v_product.sku,
                     trim_scale(v_movement.quantity_after), trim_scale(v_product.reorder_level)),
      p_data => jsonb_build_object('product_id', p_product_id, 'sku', v_product.sku,
                                 'stock_quantity', v_movement.quantity_after),
      p_audience => 'owner',
      p_reference_type => 'product',
      p_reference_id => p_product_id,
      p_severity => case when v_movement.quantity_after <= 0 then 'critical' else 'warning' end,
      p_dedupe_key => format('stock-alert:%s:%s', p_product_id, public.local_date())
    );
  end if;

  return v_movement;
end
$$;

-- Sets an absolute stock level by computing the required delta (stocktake entry).
create or replace function public.adjust_stock_to(
  p_product_id uuid,
  p_counted_quantity numeric,
  p_reason text default 'Stock adjustment',
  p_stock_count_id uuid default null
)
returns public.stock_movements
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product public.products;
  v_delta numeric(14,3);
begin
  perform public.require_role(
    array['owner', 'admin', 'manager']::public.app_role[],
    'adjust stock'
  );

  if p_counted_quantity is null or p_counted_quantity < 0 then
    raise exception 'Counted quantity must be zero or greater' using errcode = 'check_violation';
  end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'no_data_found';
  end if;

  v_delta := public.round_money(p_counted_quantity - v_product.stock_quantity);

  if v_delta = 0 then
    -- Nothing to change, but the caller still gets the current balance.
    return null;
  end if;

  return public.apply_stock_movement(
    p_product_id,
    (case when v_delta > 0 then 'adjustment_in' else 'adjustment_out' end)::public.stock_movement_type,
    v_delta,
    null::numeric,
    (case when p_stock_count_id is not null then 'stock_count' else 'manual_adjustment' end)::text,
    p_stock_count_id,
    p_reason,
    null::text,
    null::text,
    -- Stocktakes may legitimately find less than the system believes.
    true::boolean
  );
end
$$;

-- Opening stock: only allowed once per product, recorded explicitly.
create or replace function public.record_opening_stock(
  p_product_id uuid,
  p_quantity numeric,
  p_unit_cost numeric default null,
  p_notes text default null
)
returns public.stock_movements
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing integer;
begin
  perform public.require_role(
    array['owner', 'admin', 'manager']::public.app_role[],
    'record opening stock'
  );

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Opening stock quantity must be greater than zero'
      using errcode = 'check_violation';
  end if;

  select count(*) into v_existing
  from public.stock_movements
  where product_id = p_product_id and movement_type = 'opening_stock';

  if v_existing > 0 then
    raise exception 'Opening stock has already been recorded for this product'
      using errcode = 'unique_violation';
  end if;

  return public.apply_stock_movement(
    p_product_id, 'opening_stock', p_quantity, p_unit_cost,
    'opening_stock', p_product_id, 'Opening stock', p_notes,
    format('opening-stock:%s', p_product_id)
  );
end
$$;

-- -----------------------------------------------------------------------------
-- 4. Reservations (pending online payments hold stock without removing it)
-- -----------------------------------------------------------------------------
create or replace function public.reserve_stock(
  p_product_id uuid,
  p_quantity numeric,
  p_reference_type text default 'sale',
  p_reference_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product public.products;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Reservation quantity must be greater than zero' using errcode = 'check_violation';
  end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Product not found' using errcode = 'no_data_found';
  end if;

  if v_product.stock_quantity - v_product.reserved_quantity < p_quantity
     and not coalesce((select allow_negative_stock from public.business_settings where id), false) then
    raise exception 'Insufficient available stock to reserve % of %', p_quantity, v_product.name
      using errcode = 'check_violation';
  end if;

  perform set_config('sensei.stock_operation', 'on', true);
  update public.products
  set reserved_quantity = reserved_quantity + p_quantity
  where id = p_product_id;
  perform set_config('sensei.stock_operation', 'off', true);
end
$$;

create or replace function public.release_stock_reservation(
  p_product_id uuid,
  p_quantity numeric
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_quantity is null or p_quantity <= 0 then
    return;
  end if;

  perform set_config('sensei.stock_operation', 'on', true);
  update public.products
  set reserved_quantity = greatest(reserved_quantity - p_quantity, 0)
  where id = p_product_id;
  perform set_config('sensei.stock_operation', 'off', true);
end
$$;

-- -----------------------------------------------------------------------------
-- 5. Stocktaking
-- -----------------------------------------------------------------------------
create or replace function public.start_stock_count(
  p_notes text default null,
  p_category_id uuid default null
)
returns public.stock_counts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_count public.stock_counts;
begin
  v_uid := public.require_role(
    array['owner', 'admin', 'manager']::public.app_role[],
    'start a stock count'
  );

  insert into public.stock_counts (count_number, status, notes, started_by)
  values (public.next_document_number('SC', 'STK'), 'in_progress', p_notes, v_uid)
  returning * into v_count;

  insert into public.stock_count_items (stock_count_id, product_id, system_quantity, unit_cost)
  select v_count.id, p.id, p.stock_quantity, p.cost_price
  from public.products p
  where p.is_active and p.track_stock
    and (p_category_id is null or p.category_id = p_category_id);

  return v_count;
end
$$;

create or replace function public.record_stock_count_item(
  p_stock_count_id uuid,
  p_product_id uuid,
  p_counted_quantity numeric,
  p_notes text default null
)
returns public.stock_count_items
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item public.stock_count_items;
  v_count public.stock_counts;
  v_cost numeric(12,2);
begin
  perform public.require_role(
    array['owner', 'admin', 'manager', 'cashier']::public.app_role[],
    'record a stock count'
  );

  select * into v_count from public.stock_counts where id = p_stock_count_id;
  if not found then
    raise exception 'Stock count not found' using errcode = 'no_data_found';
  end if;
  if v_count.status <> 'in_progress' then
    raise exception 'This stock count is no longer open (status %)', v_count.status
      using errcode = 'check_violation';
  end if;

  select cost_price into v_cost from public.products where id = p_product_id;

  update public.stock_count_items
  set counted_quantity = p_counted_quantity,
      notes = coalesce(p_notes, notes),
      variance_value = public.round_money((p_counted_quantity - system_quantity) * coalesce(v_cost, 0))
  where stock_count_id = p_stock_count_id and product_id = p_product_id
  returning * into v_item;

  if not found then
    raise exception 'Product % is not part of this stock count', p_product_id
      using errcode = 'no_data_found';
  end if;

  return v_item;
end
$$;

create or replace function public.complete_stock_count(p_stock_count_id uuid)
returns public.stock_counts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_count public.stock_counts;
  v_item record;
  v_total_variance numeric(12,2) := 0;
begin
  v_uid := public.require_role(
    array['owner', 'admin', 'manager']::public.app_role[],
    'complete a stock count'
  );

  select * into v_count from public.stock_counts where id = p_stock_count_id for update;
  if not found then
    raise exception 'Stock count not found' using errcode = 'no_data_found';
  end if;
  if v_count.status <> 'in_progress' then
    raise exception 'Stock count is not in progress (status %)', v_count.status
      using errcode = 'check_violation';
  end if;

  for v_item in
    select * from public.stock_count_items
    where stock_count_id = p_stock_count_id
      and counted_quantity is not null
      and counted_quantity <> system_quantity
  loop
    declare
      v_movement public.stock_movements;
    begin
      v_movement := public.adjust_stock_to(
        v_item.product_id,
        v_item.counted_quantity,
        format('Stocktake variance (%s)', v_count.count_number),
        p_stock_count_id
      );

      if v_movement is null then
        -- System balance already matches the counted quantity.
        continue;
      end if;

      update public.stock_count_items
      set adjustment_movement_id = v_movement.id,
          variance_value = public.round_money(
            coalesce(v_movement.quantity_delta, 0) * coalesce(v_item.unit_cost, 0)
          )
      where id = v_item.id;

      v_total_variance := v_total_variance + coalesce(
        public.round_money(coalesce(v_movement.quantity_delta, 0) * coalesce(v_item.unit_cost, 0)),
        0
      );
    end;
  end loop;

  update public.stock_counts
  set status = 'completed',
      completed_by = v_uid,
      completed_at = now(),
      total_variance_value = v_total_variance
  where id = p_stock_count_id
  returning * into v_count;

  perform public.write_audit_log(
    'inventory.stock_count_completed', 'stock_count', p_stock_count_id::text,
    format('Stock count %s completed (variance value %s)', v_count.count_number, v_total_variance),
    null, to_jsonb(v_count)
  );

  if v_total_variance <> 0 then
    perform public.enqueue_notification_event(
      p_category => 'stock_adjustment',
      p_title => 'Stocktake completed',
      p_body => format('Stock count %s posted with a variance value of %s.',
                     v_count.count_number, public.format_kes(v_total_variance)),
      p_data => jsonb_build_object('stock_count_id', p_stock_count_id),
      p_audience => 'owner',
      p_reference_type => 'stock_count',
      p_reference_id => p_stock_count_id,
      p_severity => 'warning',
      p_amount => v_total_variance,
      p_dedupe_key => format('stock-count-completed:%s', p_stock_count_id)
    );
  end if;

  return v_count;
end
$$;

-- -----------------------------------------------------------------------------
-- 6. Purchasing: post a goods receipt (the only path that adds purchased stock)
-- -----------------------------------------------------------------------------
create or replace function public.post_goods_receipt(p_goods_receipt_id uuid)
returns public.goods_receipts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_grn public.goods_receipts;
  v_item record;
  v_total numeric(12,2) := 0;
  v_movement public.stock_movements;
begin
  v_uid := public.require_role(
    array['owner', 'admin', 'manager']::public.app_role[],
    'post a goods receipt'
  );

  select * into v_grn from public.goods_receipts where id = p_goods_receipt_id for update;
  if not found then
    raise exception 'Goods receipt not found' using errcode = 'no_data_found';
  end if;
  if v_grn.status <> 'draft' then
    raise exception 'Goods receipt % is not in draft (status %)', v_grn.grn_number, v_grn.status
      using errcode = 'check_violation';
  end if;

  for v_item in
    select * from public.goods_receipt_items where goods_receipt_id = p_goods_receipt_id
  loop
    v_movement := public.apply_stock_movement(
      v_item.product_id,
      'purchase_receipt',
      v_item.quantity_received,
      v_item.unit_cost,
      'goods_receipt',
      p_goods_receipt_id,
      format('Goods received %s', v_grn.grn_number),
      null,
      format('grn:%s:%s', p_goods_receipt_id, v_item.id)
    );

    update public.goods_receipt_items
    set stock_movement_id = v_movement.id
    where id = v_item.id;

    update public.purchase_order_items
    set quantity_received = quantity_received + v_item.quantity_received
    where id = v_item.purchase_order_item_id
      and v_item.purchase_order_item_id is not null;

    v_total := v_total + public.round_money(v_item.quantity_received * v_item.unit_cost);
  end loop;

  update public.goods_receipts
  set status = 'posted', total_cost = v_total, posted_by = v_uid, posted_at = now()
  where id = p_goods_receipt_id
  returning * into v_grn;

  -- Advance the purchase order status when everything ordered has arrived.
  if v_grn.purchase_order_id is not null then
    update public.purchase_orders po
    set status = case
      when not exists (
        select 1 from public.purchase_order_items poi
        where poi.purchase_order_id = po.id and poi.quantity_received < poi.quantity_ordered
      ) then 'received'::public.purchase_order_status
      when exists (
        select 1 from public.purchase_order_items poi
        where poi.purchase_order_id = po.id and poi.quantity_received > 0
      ) then 'partially_received'::public.purchase_order_status
      else po.status
    end
    where po.id = v_grn.purchase_order_id
      and po.status not in ('cancelled', 'closed');
  end if;

  -- Supplier liability increases by the received value.
  update public.suppliers
  set balance = balance + v_total
  where id = v_grn.supplier_id;

  perform public.write_audit_log(
    'purchasing.goods_received', 'goods_receipt', p_goods_receipt_id::text,
    format('Goods receipt %s posted (%s)', v_grn.grn_number, public.format_kes(v_total)),
    null, to_jsonb(v_grn)
  );

  perform public.enqueue_notification_event(
    p_category => 'stock_adjustment',
    p_title => 'Goods received',
    p_body => format('Goods receipt %s posted. %s added to inventory from %s.',
                   v_grn.grn_number, public.format_kes(v_total),
                   (select name from public.suppliers where id = v_grn.supplier_id)),
    p_data => jsonb_build_object('goods_receipt_id', p_goods_receipt_id),
    p_audience => 'owner',
    p_reference_type => 'goods_receipt',
    p_reference_id => p_goods_receipt_id,
    p_severity => 'info',
    p_amount => v_total,
    p_dedupe_key => format('grn-posted:%s', p_goods_receipt_id)
  );

  -- Inventory asset and supplier liability move together.
  perform public.post_journal_entry(
    p_description => format('Goods received %s', v_grn.grn_number),
    p_lines => jsonb_build_array(
      jsonb_build_object('account_code', '1040', 'debit', v_total, 'description', 'Inventory received'),
      jsonb_build_object('account_code', '2000', 'credit', v_total, 'description', 'Supplier payable')
    ),
    p_reference_type => 'goods_receipt',
    p_reference_id => p_goods_receipt_id,
    p_entry_date => v_grn.received_date
  );

  return v_grn;
end
$$;

-- -----------------------------------------------------------------------------
-- 7. Inventory valuation
-- -----------------------------------------------------------------------------
create or replace function public.inventory_valuation()
returns table (
  total_products bigint,
  total_units numeric,
  cost_value numeric,
  retail_value numeric,
  low_stock_count bigint,
  out_of_stock_count bigint
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    count(*)::bigint,
    coalesce(sum(p.stock_quantity), 0),
    coalesce(sum(public.round_money(p.stock_quantity * p.cost_price)), 0),
    coalesce(sum(public.round_money(p.stock_quantity * p.retail_price)), 0),
    count(*) filter (where p.stock_quantity > 0 and p.stock_quantity <= p.reorder_level)::bigint,
    count(*) filter (where p.stock_quantity <= 0)::bigint
  from public.products p
  where p.is_active and p.track_stock and public.is_staff()
$$;


-- =============================================================================
-- 202611280008_checkout_functions.sql
-- =============================================================================
-- =============================================================================
-- 202611280008_checkout_functions.sql
-- -----------------------------------------------------------------------------
-- Atomic POS checkout.
--
-- The frontend never decides prices, totals, discounts or payment state. It
-- sends item identifiers, quantities and *intended* payment instruments; every
-- figure is resolved and validated here, inside one transaction.
--
-- Flow (checkout_sale):
--   1. authenticate + authorise (cashier and above)
--   2. idempotency replay: the same key returns the original result
--   3. resolve prices from the catalogue (snapshotted onto the sale items)
--   4. validate discounts against the caller's limit
--   5. validate stock availability (FOR UPDATE via apply_stock_movement)
--   6. create sale + items
--   7. create payment records; cash/card/bank settle, M-Pesa stays pending
--   8. finalise: deduct stock exactly once, allocate payments, issue receipt,
--      post accounting, write audit + notification outbox rows
--   9. commit (the caller's transaction)
--
-- Sales awaiting an M-Pesa callback are 'pending_payment' with stock RESERVED,
-- never deducted, and never counted as revenue.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Normalise Kenyan MSISDN input to 2547XXXXXXXX / 2541XXXXXXXX
-- -----------------------------------------------------------------------------
create or replace function public.normalize_msisdn(p_phone text)
returns text
language plpgsql
immutable
as $$
declare
  v_digits text;
begin
  if p_phone is null then
    return null;
  end if;

  v_digits := regexp_replace(p_phone, '[^0-9]', '', 'g');

  if v_digits like '254%' and char_length(v_digits) = 12 then
    return v_digits;
  elsif v_digits like '0%' and char_length(v_digits) = 10 then
    return '254' || substr(v_digits, 2);
  elsif char_length(v_digits) = 9 and (v_digits like '7%' or v_digits like '1%') then
    return '254' || v_digits;
  end if;

  return null;
end
$$;

create or replace function public.is_valid_msisdn(p_phone text)
returns boolean
language sql
immutable
as $$
  select coalesce(public.normalize_msisdn(p_phone) ~ '^254[17][0-9]{8}$', false)
$$;

-- -----------------------------------------------------------------------------
-- 1. Cash session helpers
-- -----------------------------------------------------------------------------
create or replace function public.ensure_open_cash_session(p_cashier_id uuid)
returns public.cash_sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.cash_sessions;
begin
  select * into v_session
  from public.cash_sessions
  where cashier_id = p_cashier_id and status = 'open'
  for update;

  if found then
    return v_session;
  end if;

  insert into public.cash_sessions (session_number, cashier_id, opening_float, opened_at)
  values (public.next_document_number('CS', 'CS'), p_cashier_id, 0, now())
  returning * into v_session;

  return v_session;
end
$$;

create or replace function public.record_cash_movement(
  p_cash_session_id uuid,
  p_movement_type public.cash_movement_type,
  p_amount numeric,
  p_reference_type text default null,
  p_reference_id uuid default null,
  p_description text default null
)
returns public.cash_movements
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.cash_movements;
begin
  insert into public.cash_movements (
    cash_session_id, movement_type, amount, reference_type, reference_id, description, recorded_by
  )
  values (
    p_cash_session_id, p_movement_type, p_amount, p_reference_type, p_reference_id,
    p_description, auth.uid()
  )
  returning * into v_row;

  return v_row;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Receipt issuing
-- -----------------------------------------------------------------------------
create or replace function public.create_sale_receipt(
  p_sale_id uuid,
  p_format text default 'thermal_80'
)
returns public.receipts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sale public.sales;
  v_receipt public.receipts;
  v_settings public.business_settings;
  v_snapshot jsonb;
  v_verification text;
begin
  select * into v_receipt from public.receipts where sale_id = p_sale_id
  order by created_at limit 1;
  if found then
    return v_receipt;
  end if;

  select * into v_sale from public.sales where id = p_sale_id;
  if not found then
    raise exception 'Sale not found' using errcode = 'no_data_found';
  end if;

  select * into v_settings from public.business_settings where id;

  v_verification := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 12));

  v_snapshot := jsonb_build_object(
    'business', jsonb_build_object(
      'name', v_settings.business_name,
      'phone', v_settings.phone,
      'email', v_settings.email,
      'address', v_settings.address_line,
      'city', v_settings.city,
      'logo_url', v_settings.logo_url,
      'footer', v_settings.receipt_footer,
      'currency_symbol', v_settings.currency_symbol,
      'tax_enabled', v_settings.tax_enabled
    ),
    'sale', jsonb_build_object(
      'sale_number', v_sale.sale_number,
      'status', v_sale.status,
      'payment_status', v_sale.payment_status,
      'created_at', v_sale.created_at,
      'subtotal', v_sale.subtotal,
      'discount_total', v_sale.discount_total,
      'tax_total', v_sale.tax_total,
      'total', v_sale.total,
      'amount_paid', v_sale.amount_paid,
      'amount_due', v_sale.amount_due,
      'change_given', v_sale.change_given
    ),
    'customer', (
      select jsonb_build_object(
        'name', coalesce(c.full_name, 'Walk-in Customer'),
        'phone', c.phone,
        'code', c.customer_code
      )
      from public.customers c where c.id = v_sale.customer_id
    ),
    'cashier', (
      select jsonb_build_object('name', p.full_name, 'role', p.role)
      from public.profiles p where p.id = v_sale.cashier_id
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'description', si.description,
        'kind', si.item_kind,
        'quantity', si.quantity,
        'unit_price', si.unit_price,
        'discount', si.discount_amount,
        'line_total', si.line_total
      ) order by si.created_at)
      from public.sale_items si where si.sale_id = p_sale_id
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'method', pm.method,
        'status', pm.status,
        'amount', pm.amount,
        'reference', coalesce(pm.provider_reference, pm.reference),
        'confirmed_at', pm.confirmed_at
      ) order by pm.created_at)
      from public.payments pm where pm.sale_id = p_sale_id
    ), '[]'::jsonb)
  );

  insert into public.receipts (
    receipt_number, sale_id, format, verification_code, snapshot, created_by
  )
  values (
    public.next_document_number('RCPT', v_settings.receipt_prefix, to_char(v_sale.created_at, 'YYYYMM')),
    p_sale_id, p_format, v_verification, v_snapshot, auth.uid()
  )
  returning * into v_receipt;

  return v_receipt;
end
$$;

-- -----------------------------------------------------------------------------
-- 3. Line pricing resolution
-- -----------------------------------------------------------------------------
create or replace function public.resolve_sale_line(
  p_item jsonb,
  p_role public.app_role
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_kind text := coalesce(p_item ->> 'kind', 'product');
  v_quantity numeric := coalesce((p_item ->> 'quantity')::numeric, 0);
  v_product public.products;
  v_service public.services;
  v_unit_price numeric(12,2);
  v_unit_cost numeric(12,2) := 0;
  v_description text;
  v_sku text;
  v_discount numeric(12,2) := coalesce((p_item ->> 'discount')::numeric, 0);
  v_line_total numeric(12,2);
  v_pages integer := nullif(p_item ->> 'pages', '')::integer;
  v_copies integer := coalesce(nullif(p_item ->> 'copies', '')::integer, 1);
  v_colour text := nullif(p_item ->> 'colour_mode', '');
  v_duplex boolean := coalesce((p_item ->> 'duplex')::boolean, false);
  v_minimum numeric(12,2) := 0;
begin
  if v_kind = 'product' then
    select * into v_product from public.products where id = (p_item ->> 'product_id')::uuid;
    if not found then
      raise exception 'Product % not found', p_item ->> 'product_id' using errcode = 'no_data_found';
    end if;
    if not v_product.is_active or not v_product.is_sellable then
      raise exception 'Product % is not available for sale', v_product.name
        using errcode = 'check_violation';
    end if;

    v_description := v_product.name;
    v_sku := v_product.sku;
    v_unit_cost := v_product.cost_price;

    -- Default to the catalogue price. A different price is only honoured for
    -- manager-and-above (price override) and is audited by the caller.
    v_unit_price := v_product.retail_price;
    if p_item ? 'unit_price' and (p_item ->> 'unit_price') is not null then
      if public.role_rank(p_role) < public.role_rank('manager')
         and (p_item ->> 'unit_price')::numeric <> v_product.retail_price then
        raise exception 'You are not permitted to override the price of %', v_product.name
          using errcode = 'insufficient_privilege';
      end if;
      v_unit_price := public.round_money((p_item ->> 'unit_price')::numeric);
    end if;

    if v_product.track_stock then
      if public.available_stock(v_product.id) < v_quantity then
        raise exception 'Insufficient stock for %: available %, requested %',
          v_product.name, public.available_stock(v_product.id), v_quantity
          using errcode = 'check_violation';
      end if;
    end if;

  elsif v_kind = 'service' then
    select * into v_service from public.services where id = (p_item ->> 'service_id')::uuid;
    if not found then
      raise exception 'Service % not found', p_item ->> 'service_id' using errcode = 'no_data_found';
    end if;
    if not v_service.is_active or not v_service.is_sellable then
      raise exception 'Service % is not available', v_service.name using errcode = 'check_violation';
    end if;

    v_description := v_service.name;
    v_sku := v_service.service_code;
    v_minimum := v_service.minimum_charge;

    -- Printing quantities are derived from pages x copies, never trusted blindly.
    if v_service.supports_print_options and v_pages is not null then
      v_quantity := v_pages * v_copies;
      if v_colour = 'colour' and v_service.color_price is not null then
        v_unit_price := v_service.color_price;
      elsif v_colour = 'black_white' and v_service.bw_price is not null then
        v_unit_price := v_service.bw_price;
      else
        v_unit_price := v_service.unit_price;
      end if;
      if v_duplex then
        v_quantity := v_quantity * 2;
        v_unit_price := v_unit_price;
      end if;
      v_description := format('%s — %s %s × %s',
        v_service.name,
        coalesce(replace(v_colour, '_', ' '), 'standard'),
        v_pages, v_copies);
    else
      v_unit_price := v_service.unit_price;
    end if;

    if p_item ? 'unit_price' and (p_item ->> 'unit_price') is not null then
      if v_service.pricing_method <> 'quotation'
         and public.role_rank(p_role) < public.role_rank('manager')
         and (p_item ->> 'unit_price')::numeric <> v_unit_price then
        raise exception 'You are not permitted to override the price of %', v_service.name
          using errcode = 'insufficient_privilege';
      end if;
      v_unit_price := public.round_money((p_item ->> 'unit_price')::numeric);
    end if;

    if v_service.pricing_method = 'quotation' and coalesce(v_unit_price, 0) <= 0 then
      raise exception 'Service % requires a quotation amount', v_service.name
        using errcode = 'check_violation';
    end if;

  else
    raise exception 'Unknown sale item kind: %', v_kind using errcode = 'check_violation';
  end if;

  if v_quantity is null or v_quantity <= 0 then
    raise exception 'Item quantity must be greater than zero (% description)', v_description
      using errcode = 'check_violation';
  end if;

  if v_unit_price is null or v_unit_price < 0 then
    raise exception 'Invalid unit price for %', v_description using errcode = 'check_violation';
  end if;

  v_line_total := public.round_money(v_quantity * v_unit_price);
  if v_line_total < v_minimum then
    v_line_total := v_minimum;
  end if;

  if v_discount < 0 then
    raise exception 'Discount cannot be negative' using errcode = 'check_violation';
  end if;
  if v_discount > v_line_total then
    raise exception 'Discount exceeds the line total for %', v_description
      using errcode = 'check_violation';
  end if;

  v_line_total := public.round_money(v_line_total - v_discount);

  return jsonb_build_object(
    'kind', v_kind,
    'product_id', case when v_kind = 'product' then v_product.id else null end,
    'service_id', case when v_kind = 'service' then v_service.id else null end,
    'service_job_id', nullif(p_item ->> 'service_job_id', '')::uuid,
    'description', v_description,
    'sku', v_sku,
    'quantity', v_quantity,
    'unit_price', v_unit_price,
    'unit_cost', v_unit_cost,
    'discount_amount', public.round_money(v_discount),
    'line_total', v_line_total,
    'line_cost', public.round_money(v_quantity * v_unit_cost),
    'track_stock', coalesce(v_product.track_stock, false)
  );
end
$$;

-- -----------------------------------------------------------------------------
-- 4. Finalisation (the single place a sale becomes revenue)
-- -----------------------------------------------------------------------------
create or replace function public.finalize_sale(p_sale_id uuid)
returns public.sales
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sale public.sales;
  v_item record;
  v_paid numeric(12,2);
  v_credit numeric(12,2);
  v_pending numeric(12,2);
  v_session public.cash_sessions;
begin
  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale not found' using errcode = 'no_data_found';
  end if;

  if v_sale.status = 'completed' then
    return v_sale;
  end if;

  if v_sale.status in ('cancelled', 'refunded') then
    raise exception 'Sale % cannot be finalised (status %)', v_sale.sale_number, v_sale.status
      using errcode = 'check_violation';
  end if;

  select
    coalesce(sum(amount) filter (where status = 'successful' and method <> 'customer_credit'), 0),
    coalesce(sum(amount) filter (where status = 'successful' and method = 'customer_credit'), 0),
    coalesce(sum(amount) filter (where status = 'pending'), 0)
  into v_paid, v_credit, v_pending
  from public.payments
  where sale_id = p_sale_id;

  -- A sale is only settled when confirmed money (plus approved credit) covers it.
  if public.round_money(v_paid + v_credit) < public.round_money(v_sale.total) then
    -- Not yet payable: keep the sale open, release nothing, deduct nothing.
    update public.sales
    set amount_paid = public.round_money(v_paid + v_credit),
        amount_due = public.round_money(v_sale.total - v_paid - v_credit),
        payment_status = case
          when public.round_money(v_paid + v_credit) > 0 then 'partial'::public.sale_payment_status
          else 'unpaid'::public.sale_payment_status
        end,
        status = case
          when v_sale.status = 'held' then v_sale.status
          else 'pending_payment'::public.sale_status
        end
    where id = p_sale_id
    returning * into v_sale;

    return v_sale;
  end if;

  -- Deduct inventory exactly once, per sale item.
  for v_item in select * from public.sale_items where sale_id = p_sale_id
  loop
    if v_item.item_kind = 'product' and v_item.product_id is not null then
      declare
        v_track boolean;
      begin
        select track_stock into v_track from public.products where id = v_item.product_id;
        if coalesce(v_track, false) then
          perform public.apply_stock_movement(
            v_item.product_id,
            'sale',
            -1 * v_item.quantity,
            v_item.unit_cost,
            'sale',
            p_sale_id,
            format('Sale %s', v_sale.sale_number),
            null,
            format('sale-item:%s', v_item.id)
          );

          perform public.release_stock_reservation(v_item.product_id, v_item.quantity);
        end if;
      end;
    end if;
  end loop;

  -- Cash handling: attach to the cashier's open session.
  select coalesce(sum(p.amount), 0) into v_paid
  from public.payments p
  where p.sale_id = p_sale_id and p.method = 'cash' and p.status = 'successful';

  if v_paid > 0 then
    v_session := public.ensure_open_cash_session(v_sale.cashier_id);
    perform public.record_cash_movement(
      v_session.id, 'sale_cash_in', v_paid, 'sale', p_sale_id,
      format('Cash received for %s', v_sale.sale_number)
    );
    update public.cash_sessions
    set total_cash_sales = total_cash_sales + v_paid
    where id = v_session.id;
  end if;

  update public.cash_sessions cs
  set total_mpesa = cs.total_mpesa + coalesce((
        select sum(p.amount) from public.payments p
        where p.sale_id = p_sale_id and p.method = 'mpesa' and p.status = 'successful'
      ), 0),
      total_card = cs.total_card + coalesce((
        select sum(p.amount) from public.payments p
        where p.sale_id = p_sale_id and p.method = 'card' and p.status = 'successful'
      ), 0),
      total_bank = cs.total_bank + coalesce((
        select sum(p.amount) from public.payments p
        where p.sale_id = p_sale_id and p.method = 'bank_transfer' and p.status = 'successful'
      ), 0)
  where cs.cashier_id = v_sale.cashier_id and cs.status = 'open';

  update public.sales
  set status = 'completed',
      payment_status = 'paid',
      amount_paid = public.round_money(v_paid + v_credit + coalesce((
        select sum(p.amount) from public.payments p
        where p.sale_id = p_sale_id and p.status = 'successful' and p.method in ('mpesa', 'card', 'bank_transfer')
      ), 0)),
      amount_due = 0,
      credit_amount = v_credit,
      completed_at = now(),
      expires_at = null
  where id = p_sale_id
  returning * into v_sale;

  -- Receipt (idempotent by sale).
  perform public.create_sale_receipt(p_sale_id, 'thermal_80');

  -- Accounting (double entry).
  perform public.post_sale_journal(p_sale_id);

  perform public.write_audit_log(
    'sale.completed', 'sale', p_sale_id::text,
    format('Sale %s completed for %s', v_sale.sale_number, public.format_kes(v_sale.total)),
    null,
    jsonb_build_object('total', v_sale.total, 'payment_status', v_sale.payment_status),
    jsonb_build_object('cashier_id', v_sale.cashier_id)
  );

  -- Owner real-time notification.
  perform public.enqueue_notification_event(
    p_category => 'sale_completed',
    p_title => 'New sale completed',
    p_body => format('%s — %s — %s',
      public.format_kes(v_sale.total),
      v_sale.sale_number,
      coalesce((select full_name from public.profiles where id = v_sale.cashier_id), 'Staff')),
    p_data => jsonb_build_object(
      'sale_id', p_sale_id,
      'sale_number', v_sale.sale_number,
      'total', v_sale.total,
      'screen', 'sale',
      'deep_link', format('sensei://sales/%s', p_sale_id)
    ),
    p_audience => 'owner',
    p_reference_type => 'sale',
    p_reference_id => p_sale_id,
    p_severity => 'success',
    p_amount => v_sale.total,
    p_dedupe_key => format('sale-completed:%s', p_sale_id)
  );

  return v_sale;
end
$$;

-- -----------------------------------------------------------------------------
-- 5. Checkout entry point
-- -----------------------------------------------------------------------------
-- -----------------------------------------------------------------------------
-- 5. Checkout entry point
-- -----------------------------------------------------------------------------
-- p_payload shape:
-- {
--   "customer_id": uuid|null,
--   "items": [{ "kind": "product"|"service", "product_id": uuid, "service_id": uuid,
--               "quantity": n, "unit_price": n?, "discount": n?,
--               "pages": n?, "copies": n?, "colour_mode": "colour"|"black_white",
--               "duplex": bool?, "service_job_id": uuid? }],
--   "discount_total": n,                 -- optional order-level discount
--   "payments": [{ "method": "cash"|"mpesa"|"card"|"bank_transfer"|"customer_credit",
--                  "amount": n, "phone": "+2547...", "reference": "..." }],
--   "cash_tendered": n,                  -- optional, drives change calculation
--   "hold": bool,                         -- park the sale without finalising
--   "resume_sale_id": uuid,               -- resume a held sale
--   "notes": "..."
-- }
create or replace function public.checkout_sale(
  p_payload jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_role public.app_role;
  v_settings public.business_settings;
  v_items jsonb;
  v_resolved jsonb;
  v_line jsonb;
  v_subtotal numeric(12,2) := 0;
  v_cost_total numeric(12,2) := 0;
  v_line_discount numeric(12,2) := 0;
  v_order_discount numeric(12,2) := 0;
  v_max_order_discount numeric(12,2);
  v_total numeric(12,2);
  v_customer_id uuid;
  v_customer public.customers;
  v_sale public.sales;
  v_existing public.sales;
  v_payment public.payments;
  v_payments_json jsonb;
  v_payment_json jsonb;
  v_confirmed numeric(12,2) := 0;
  v_credit numeric(12,2) := 0;
  v_pending numeric(12,2) := 0;
  v_cash_tendered numeric(12,2);
  v_change numeric(12,2) := 0;
  v_hold boolean;
  v_method text;
  v_amount numeric(12,2);
  v_phone text;
  v_reference text;
  v_remaining numeric(12,2);
  v_sale_id uuid;
  v_receipt public.receipts;
  v_item_count numeric(14,3) := 0;
  v_now timestamptz := now();
begin
  v_uid := public.require_role(
    array['owner', 'admin', 'manager', 'cashier']::public.app_role[],
    'check out a sale'
  );
  v_role := public.current_app_role();
  select * into v_settings from public.business_settings where id;

  -- ---------------------------------------------------------------------------
  -- Idempotency replay
  -- ---------------------------------------------------------------------------
  if p_idempotency_key is not null then
    select * into v_existing from public.sales where idempotency_key = p_idempotency_key;
    if found then
      select * into v_receipt from public.receipts where sale_id = v_existing.id limit 1;
      return jsonb_build_object(
        'sale_id', v_existing.id,
        'sale_number', v_existing.sale_number,
        'status', v_existing.status,
        'payment_status', v_existing.payment_status,
        'subtotal', v_existing.subtotal,
        'discount_total', v_existing.discount_total,
        'total', v_existing.total,
        'amount_paid', v_existing.amount_paid,
        'amount_due', v_existing.amount_due,
        'change_given', v_existing.change_given,
        'receipt_number', v_receipt.receipt_number,
        'receipt_verification_code', v_receipt.verification_code,
        'payments', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', p.id, 'method', p.method, 'status', p.status, 'amount', p.amount,
            'reference', coalesce(p.provider_reference, p.reference)
          ))
          from public.payments p where p.sale_id = v_existing.id
        ), '[]'::jsonb),
        'idempotent_replay', true
      );
    end if;
  end if;

  v_hold := coalesce((p_payload ->> 'hold')::boolean, false);
  if v_hold and public.role_rank(v_role) < public.role_rank('cashier') then
    raise exception 'You are not permitted to hold sales' using errcode = 'insufficient_privilege';
  end if;

  -- ---------------------------------------------------------------------------
  -- Resume a held sale
  -- ---------------------------------------------------------------------------
  if nullif(p_payload ->> 'resume_sale_id', '') is not null then
    select * into v_sale from public.sales
    where id = (p_payload ->> 'resume_sale_id')::uuid
    for update;

    if not found then
      raise exception 'Held sale not found' using errcode = 'no_data_found';
    end if;
    if v_sale.status <> 'held' then
      raise exception 'Only held sales can be resumed (status %)', v_sale.status
        using errcode = 'check_violation';
    end if;
    if v_sale.cashier_id <> v_uid
       and public.role_rank(v_role) < public.role_rank('manager') then
      raise exception 'You can only resume your own held sales'
        using errcode = 'insufficient_privilege';
    end if;

    update public.sales
    set status = 'pending_payment',
        idempotency_key = coalesce(p_idempotency_key, idempotency_key)
    where id = v_sale.id;

    delete from public.sale_items where sale_id = v_sale.id;
    v_sale_id := v_sale.id;
    v_customer_id := v_sale.customer_id;
  end if;

  -- ---------------------------------------------------------------------------
  -- Payload validation
  -- ---------------------------------------------------------------------------
  v_items := p_payload -> 'items';
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'A sale requires at least one item' using errcode = 'check_violation';
  end if;
  if jsonb_array_length(v_items) > 200 then
    raise exception 'A sale cannot contain more than 200 lines' using errcode = 'check_violation';
  end if;

  if v_customer_id is null then
    v_customer_id := nullif(p_payload ->> 'customer_id', '')::uuid;
  end if;
  if v_customer_id is null then
    select id into v_customer_id from public.customers where is_walk_in limit 1;
  else
    select * into v_customer from public.customers where id = v_customer_id;
    if not found then
      raise exception 'Customer not found' using errcode = 'no_data_found';
    end if;
    if not v_customer.is_active then
      raise exception 'Customer account is inactive' using errcode = 'check_violation';
    end if;
  end if;

  -- ---------------------------------------------------------------------------
  -- Price every line server-side
  -- ---------------------------------------------------------------------------
  select coalesce(jsonb_agg(public.resolve_sale_line(item, v_role)), '[]'::jsonb)
  into v_resolved
  from jsonb_array_elements(v_items) as item;

  for v_line in select * from jsonb_array_elements(v_resolved)
  loop
    v_subtotal := v_subtotal + (v_line ->> 'line_total')::numeric;
    v_cost_total := v_cost_total + (v_line ->> 'line_cost')::numeric;
    v_line_discount := v_line_discount + (v_line ->> 'discount_amount')::numeric;
    v_item_count := v_item_count + (v_line ->> 'quantity')::numeric;
  end loop;

  -- Order-level discount validation
  v_max_order_discount := case
    when public.role_rank(v_role) >= public.role_rank('manager') then v_subtotal
    when v_role = 'cashier' then public.round_money(v_subtotal * coalesce(v_settings.max_discount_percent_cashier, 0) / 100)
    else 0
  end;

  if p_payload ? 'discount_total' then
    v_order_discount := public.round_money(coalesce(nullif(p_payload ->> 'discount_total', '')::numeric, 0));
  end if;

  if v_order_discount < 0 then
    raise exception 'Discount cannot be negative' using errcode = 'check_violation';
  end if;
  if v_order_discount > v_max_order_discount then
    raise exception 'Discount of % exceeds your limit of %',
      v_order_discount, v_max_order_discount
      using errcode = 'insufficient_privilege';
  end if;

  v_total := public.round_money(v_subtotal - v_order_discount);
  if v_total < 0 then
    raise exception 'Sale total cannot be negative' using errcode = 'check_violation';
  end if;

  -- ---------------------------------------------------------------------------
  -- Persist the sale header
  -- ---------------------------------------------------------------------------
  if v_sale_id is null then
    insert into public.sales (
      sale_number, customer_id, cashier_id, status, payment_status,
      subtotal, discount_total, tax_total, total, amount_due,
      cost_total, gross_profit, item_count, notes, hold_label,
      idempotency_key, created_by, created_at, expires_at
    )
    values (
      public.next_document_number('SALE', 'SDC'), v_customer_id, v_uid,
      case when v_hold then 'held'::public.sale_status else 'pending_payment'::public.sale_status end,
      'unpaid', v_subtotal, public.round_money(v_line_discount + v_order_discount), 0,
      v_total, v_total, v_cost_total,
      public.round_money(v_total - v_cost_total), v_item_count,
      nullif(p_payload ->> 'notes', ''),
      nullif(p_payload ->> 'hold_label', ''),
      p_idempotency_key, v_uid, v_now,
      case when v_hold then v_now + make_interval(mins => coalesce(v_settings.pending_sale_expiry_minutes, 30)) else null end
    )
    returning id into v_sale_id;
  else
    update public.sales
    set customer_id = v_customer_id,
        subtotal = v_subtotal,
        discount_total = public.round_money(v_line_discount + v_order_discount),
        total = v_total,
        amount_due = v_total,
        cost_total = v_cost_total,
        gross_profit = public.round_money(v_total - v_cost_total),
        item_count = v_item_count,
        status = case when v_hold then 'held'::public.sale_status else 'pending_payment'::public.sale_status end
    where id = v_sale_id;
  end if;

  -- Insert the priced lines
  insert into public.sale_items (
    sale_id, item_kind, product_id, service_id, service_job_id, description, sku,
    quantity, unit_price, unit_cost, discount_amount, line_total, line_cost, line_profit
  )
  select
    v_sale_id,
    (line ->> 'kind')::public.sale_item_kind,
    nullif(line ->> 'product_id', '')::uuid,
    nullif(line ->> 'service_id', '')::uuid,
    nullif(line ->> 'service_job_id', '')::uuid,
    line ->> 'description',
    line ->> 'sku',
    (line ->> 'quantity')::numeric,
    (line ->> 'unit_price')::numeric,
    (line ->> 'unit_cost')::numeric,
    (line ->> 'discount_amount')::numeric,
    (line ->> 'line_total')::numeric,
    (line ->> 'line_cost')::numeric,
    public.round_money((line ->> 'line_total')::numeric - (line ->> 'line_cost')::numeric)
  from jsonb_array_elements(v_resolved) as line;

  -- ---------------------------------------------------------------------------
  -- Held sale: no payments, no stock movement, expires automatically.
  -- ---------------------------------------------------------------------------
  if v_hold then
    perform public.write_audit_log(
      'sale.held', 'sale', v_sale_id::text, 'Sale held at POS', null, null,
      jsonb_build_object('total', v_total)
    );
    return jsonb_build_object(
      'sale_id', v_sale_id,
      'status', 'held',
      'total', v_total,
      'held', true,
      'idempotent_replay', false
    );
  end if;

  -- ---------------------------------------------------------------------------
  -- Reserve stock for any payment that still needs provider confirmation.
  -- ---------------------------------------------------------------------------
  v_payments_json := coalesce(p_payload -> 'payments', '[]'::jsonb);
  if jsonb_typeof(v_payments_json) <> 'array' then
    raise exception 'payments must be an array' using errcode = 'check_violation';
  end if;

  v_remaining := v_total;

  if jsonb_array_length(v_payments_json) = 0 and v_total > 0 then
    raise exception 'A payment is required to complete the sale' using errcode = 'check_violation';
  end if;

  -- Ensure sum of intended payments covers the total.
  declare
    v_declared_total numeric(12,2) := 0;
  begin
    for v_payment_json in select * from jsonb_array_elements(v_payments_json)
    loop
      v_amount := public.round_money(coalesce((v_payment_json ->> 'amount')::numeric, 0));
      if v_amount <= 0 then
        raise exception 'Payment amounts must be greater than zero' using errcode = 'check_violation';
      end if;
      v_declared_total := v_declared_total + v_amount;
    end loop;

    if public.round_money(v_declared_total) < v_total then
      raise exception 'Payments total % does not cover the sale total of %',
        v_declared_total, v_total
        using errcode = 'check_violation';
    end if;
  end;

  -- ---------------------------------------------------------------------------
  -- Create payment records
  -- ---------------------------------------------------------------------------
  v_cash_tendered := public.round_money(
    coalesce((p_payload ->> 'cash_tendered')::numeric,
             coalesce((select sum((p ->> 'amount')::numeric)
                       from jsonb_array_elements(v_payments_json) p
                       where p ->> 'method' = 'cash'), 0))
  );

  for v_payment_json in select * from jsonb_array_elements(v_payments_json)
  loop
    v_method := coalesce(v_payment_json ->> 'method', 'cash');
    v_amount := public.round_money((v_payment_json ->> 'amount')::numeric);

    if v_method not in ('cash', 'mpesa', 'card', 'bank_transfer', 'customer_credit') then
      raise exception 'Unsupported payment method: %', v_method using errcode = 'check_violation';
    end if;

    -- Never allocate more than the outstanding balance to this sale.
    if v_amount > v_remaining then
      if v_method = 'cash' then
        -- The excess is change, not a payment.
        v_change := v_change + public.round_money(v_amount - v_remaining);
        v_amount := v_remaining;
      else
        raise exception 'Payment amount % exceeds the outstanding balance of %',
          v_amount, v_remaining using errcode = 'check_violation';
      end if;
    end if;

    if v_amount <= 0 then
      continue;
    end if;

    v_reference := nullif(v_payment_json ->> 'reference', '');
    v_phone := public.normalize_msisdn(nullif(v_payment_json ->> 'phone', ''));

    -- Method-specific validation
    if v_method = 'customer_credit' then
      perform public.require_role(
        array['owner', 'admin', 'manager']::public.app_role[],
        'issue customer credit'
      );
      select * into v_customer from public.customers where id = v_customer_id;
      if not v_customer.credit_enabled then
        raise exception 'Customer % does not have a credit account', coalesce(v_customer.full_name, 'record')
          using errcode = 'check_violation';
      end if;
      if public.round_money(v_customer.outstanding_balance + v_amount) > v_customer.credit_limit then
        raise exception 'Credit of % would exceed the customer credit limit of %',
          v_amount, v_customer.credit_limit using errcode = 'check_violation';
      end if;
    end if;

    if v_method = 'mpesa' then
      if not public.is_valid_msisdn(v_phone) then
        raise exception 'A valid Safaricom phone number (+2547XXXXXXXX) is required for M-Pesa'
          using errcode = 'check_violation';
      end if;
      if not v_settings.mpesa_enabled then
        raise exception 'M-Pesa is not enabled in business settings'
          using errcode = 'feature_not_supported';
      end if;
    end if;

    if v_method in ('card', 'bank_transfer') and v_reference is null then
      raise exception 'A reference is required for % payments', replace(v_method, '_', ' ')
        using errcode = 'check_violation';
    end if;

    insert into public.payments (
      payment_number, sale_id, method, status, amount, currency,
      reference, provider_reference, payer_phone, amount_received,
      change_given, recorded_by, confirmed_by, confirmed_at, idempotency_key
    )
    values (
      public.next_document_number('PAY', 'PAY'),
      v_sale_id, v_method::public.payment_method,
      case when v_method in ('cash', 'card', 'bank_transfer', 'customer_credit')
           then 'successful'::public.payment_status
           else 'pending'::public.payment_status end,
      v_amount, 'KES', v_reference, null, v_phone,
      case when v_method = 'cash' then v_amount else 0 end,
      case when v_method = 'cash' and v_change > 0 then v_change else 0 end,
      v_uid,
      case when v_method in ('cash', 'card', 'bank_transfer', 'customer_credit') then v_uid end,
      case when v_method in ('cash', 'card', 'bank_transfer', 'customer_credit') then v_now end,
      case when p_idempotency_key is not null then p_idempotency_key || ':' || v_method END
    )
    returning * into v_payment;

    if v_method in ('cash', 'card', 'bank_transfer', 'customer_credit') then
      insert into public.payment_allocations (payment_id, sale_id, amount, allocated_by)
      values (v_payment.id, v_sale_id, v_amount, v_uid);

      if v_method = 'customer_credit' then
        v_credit := v_credit + v_amount;
        update public.customers
        set outstanding_balance = outstanding_balance + v_amount
        where id = v_customer_id;
      else
        v_confirmed := v_confirmed + v_amount;
      end if;
    else
      v_pending := v_pending + v_amount;

      -- Create the STK Push attempt record the API layer will drive.
      declare
        v_attempt_no integer;
      begin
        select coalesce(max(attempt_number), 0) + 1 into v_attempt_no
        from public.payment_attempts where payment_id = v_payment.id;

        insert into public.payment_attempts (
          payment_id, sale_id, attempt_number, provider, status, phone_number, amount,
          created_by, expires_at
        )
        values (
          v_payment.id, v_sale_id, v_attempt_no, 'mpesa', 'created', v_phone, v_amount,
          v_uid, v_now + interval '2 minutes'
        );
      end;
    end if;

    v_remaining := public.round_money(v_remaining - v_amount);
  end loop;

  -- ---------------------------------------------------------------------------
  -- Reserve stock while a provider confirmation is outstanding.
  -- ---------------------------------------------------------------------------
  if v_pending > 0 then
    for v_line in select * from jsonb_array_elements(v_resolved)
    loop
      if (v_line ->> 'kind') = 'product' and coalesce((v_line ->> 'track_stock')::boolean, false) then
        perform public.reserve_stock(
          (v_line ->> 'product_id')::uuid,
          (v_line ->> 'quantity')::numeric,
          'sale',
          v_sale_id
        );
      end if;
    end loop;

    update public.sales
    set status = 'pending_payment',
        expires_at = v_now + make_interval(mins => coalesce(v_settings.pending_sale_expiry_minutes, 30)),
        amount_paid = public.round_money(v_confirmed + v_credit),
        amount_due = public.round_money(v_total - v_confirmed - v_credit),
        payment_status = case
          when public.round_money(v_confirmed + v_credit) > 0 then 'partial'::public.sale_payment_status
          else 'unpaid'::public.sale_payment_status
        end,
        change_given = v_change
    where id = v_sale_id;
  end if;

  -- ---------------------------------------------------------------------------
  -- Finalise: once confirmed money (+ credit) covers the total this deducts
  -- stock, allocates payments, issues the receipt and posts accounting.
  -- ---------------------------------------------------------------------------
  v_sale := public.finalize_sale(v_sale_id);

  select * into v_receipt from public.receipts where sale_id = v_sale_id limit 1;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'method', p.method,
    'status', p.status,
    'amount', p.amount,
    'reference', coalesce(p.provider_reference, p.reference),
    'payer_phone', p.payer_phone
  ) order by p.created_at), '[]'::jsonb)
  into v_payments_json
  from public.payments p where p.sale_id = v_sale_id;

  return jsonb_build_object(
    'sale_id', v_sale.id,
    'sale_number', v_sale.sale_number,
    'status', v_sale.status,
    'payment_status', v_sale.payment_status,
    'subtotal', v_sale.subtotal,
    'discount_total', v_sale.discount_total,
    'tax_total', v_sale.tax_total,
    'total', v_sale.total,
    'amount_paid', v_sale.amount_paid,
    'amount_due', v_sale.amount_due,
    'change_given', v_sale.change_given,
    'credit_amount', v_sale.credit_amount,
    'payment_pending', v_sale.payment_status <> 'paid',
    'receipt_number', v_receipt.receipt_number,
    'receipt_verification_code', v_receipt.verification_code,
    'payments', v_payments_json,
    'idempotent_replay', false
  );
end
$$;

comment on function public.checkout_sale is
  'Trusted, atomic POS checkout. Prices, discounts and totals are resolved from '
  'the catalogue; stock is deducted exactly once; M-Pesa sales stay pending until '
  'a verified callback confirms the payment.';

-- -----------------------------------------------------------------------------
-- 6. Expiry of abandoned held / pending sales
-- -----------------------------------------------------------------------------
create or replace function public.expire_stale_sales()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sale record;
  v_count integer := 0;
begin
  for v_sale in
    select s.id from public.sales s
    where s.status in ('held', 'pending_payment')
      and s.expires_at is not null
      and s.expires_at < now()
      and not exists (
        select 1 from public.payments p
        where p.sale_id = s.id and p.status = 'successful'
      )
  loop
    -- Release reservations, cancel the sale, fail the outstanding attempts.
    update public.payment_attempts
    set status = 'timed_out',
        result_description = coalesce(result_description, 'Sale expired before confirmation')
    where sale_id = v_sale.id and status in ('created', 'requesting', 'requested', 'awaiting_confirmation');

    update public.payments
    set status = 'cancelled', failure_reason = 'Sale expired before confirmation'
    where sale_id = v_sale.id and status = 'pending';

    update public.sales
    set status = 'cancelled',
        cancel_reason = 'Expired without confirmed payment',
        cancelled_at = now()
    where id = v_sale.id and status in ('held', 'pending_payment');

    -- Clear reservations for those lines.
    declare
      v_line record;
    begin
      for v_line in
        select product_id, quantity from public.sale_items
        where sale_id = v_sale.id and product_id is not null
      loop
        perform public.release_stock_reservation(v_line.product_id, v_line.quantity);
      end loop;
    end;

    v_count := v_count + 1;
  end loop;

  return v_count;
end
$$;

-- -----------------------------------------------------------------------------
-- 7. Sale cancellation
-- -----------------------------------------------------------------------------
create or replace function public.cancel_sale(
  p_sale_id uuid,
  p_reason text
)
returns public.sales
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_uid uuid;
  v_sale public.sales;
  v_item record;
begin
  v_uid := public.require_role(
    array['owner', 'admin', 'manager']::public.app_role[],
    'cancel a sale'
  );

  if p_reason is null or char_length(trim(p_reason)) = 0 then
    raise exception 'A cancellation reason is required' using errcode = 'check_violation';
  end if;

  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale not found' using errcode = 'no_data_found';
  end if;

  if v_sale.status = 'cancelled' then
    return v_sale;
  end if;

  if v_sale.status = 'completed' then
    raise exception 'Completed sales cannot be cancelled; use the refund workflow'
      using errcode = 'restrict_violation';
  end if;

  -- Release any reservations held for a pending payment.
  for v_item in select * from public.sale_items where sale_id = p_sale_id
  loop
    if v_item.product_id is not null then
      perform public.release_stock_reservation(v_item.product_id, v_item.quantity);
    end if;
  end loop;

  update public.payments
  set status = 'cancelled', failure_reason = 'Sale cancelled: ' || p_reason
  where sale_id = p_sale_id and status = 'pending';

  update public.payment_attempts
  set status = 'cancelled', result_description = coalesce(result_description, 'Sale cancelled')
  where sale_id = p_sale_id
    and status in ('created', 'requesting', 'requested', 'awaiting_confirmation');

  update public.sales
  set status = 'cancelled',
      cancelled_by = v_uid,
      cancelled_at = now(),
      cancel_reason = p_reason,
      expires_at = null
  where id = p_sale_id
  returning * into v_sale;

  perform public.write_audit_log(
    'sale.cancelled', 'sale', p_sale_id::text,
    format('Sale %s cancelled: %s', v_sale.sale_number, p_reason),
    null, to_jsonb(v_sale)
  );

  perform public.enqueue_notification_event(
    p_category => 'sale_cancelled',
    p_title => 'Sale cancelled',
    p_body => format('%s (%s) was cancelled by %s: %s',
      v_sale.sale_number, public.format_kes(v_sale.total),
      coalesce((select full_name from public.profiles where id = v_uid), 'staff'),
      p_reason),
    p_data => jsonb_build_object('sale_id', p_sale_id, 'sale_number', v_sale.sale_number,
                               'deep_link', format('sensei://sales/%s', p_sale_id)),
    p_audience => 'owner',
    p_reference_type => 'sale',
    p_reference_id => p_sale_id,
    p_severity => 'warning',
    p_amount => v_sale.total,
    p_dedupe_key => format('sale-cancelled:%s', p_sale_id)
  );

  return v_sale;
end
$$;


-- =============================================================================
-- 202611280009_payment_functions.sql
-- =============================================================================
-- =============================================================================
-- 202611280009_payment_functions.sql
-- -----------------------------------------------------------------------------
-- Payment lifecycle: creation, confirmation, allocation, Daraja callback
-- processing, reconciliation, refunds and reversals.
--
-- The single most important rule in this file:
--
--   A successfully SENT STK Push is NOT a payment.
--
-- Only process_mpesa_callback() (a verified Safaricom callback) or
-- reconcile_payment_attempt() (an authoritative STK Query response) may move a
-- payment to 'successful', and both are idempotent.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 2. Payment status transition guard
-- -----------------------------------------------------------------------------
create or replace function public.guard_payment_transitions()
returns trigger
language plpgsql
as $$
begin
  if new.status is distinct from old.status then
    -- Terminal financial states are sticky.
    if old.status in ('refunded', 'reversed') and new.status not in ('refunded', 'reversed') then
      raise exception 'A % payment cannot return to %', old.status, new.status
        using errcode = 'restrict_violation';
    end if;

    if old.status = 'successful' and new.status not in ('refunded', 'reversed') then
      raise exception 'A successful payment can only be refunded or reversed (attempted %), '
        'using errcode = restrict_violation', new.status
        using errcode = 'restrict_violation';
    end if;

    if old.status in ('failed', 'cancelled') and new.status = 'successful' then
      raise exception 'A % payment cannot be marked successful; create a new payment attempt',
        old.status
        using errcode = 'restrict_violation';
    end if;
  end if;

  -- Confirmed money is immutable.
  if old.status = 'successful' and new.amount is distinct from old.amount then
    raise exception 'The amount of a successful payment cannot be edited'
      using errcode = 'restrict_violation';
  end if;

  return new;
end
$$;

drop trigger if exists trg_payments_guard_transitions on public.payments;
create trigger trg_payments_guard_transitions
  before update on public.payments
  for each row execute function public.guard_payment_transitions();

-- -----------------------------------------------------------------------------
-- 3. Confirm a payment and re-evaluate the sale
-- -----------------------------------------------------------------------------
create or replace function public.confirm_payment(
  p_payment_id uuid,
  p_provider_reference text default null,
  p_amount_received numeric default null,
  p_confirmed_at timestamptz default null,
  p_metadata jsonb default '{}'::jsonb
)
returns public.payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment public.payments;
  v_sale public.sales;
  v_allocated numeric(12,2);
  v_expected numeric(12,2);
begin
  select * into v_payment from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'Payment not found' using errcode = 'no_data_found';
  end if;

  -- Idempotent: already confirmed payments are returned untouched.
  if v_payment.status = 'successful' then
    return v_payment;
  end if;

  if v_payment.status not in ('pending') then
    raise exception 'Payment % cannot be confirmed from status %',
      v_payment.payment_number, v_payment.status
      using errcode = 'restrict_violation';
  end if;

  v_expected := v_payment.amount;

  if p_amount_received is not null
     and public.round_money(p_amount_received) < public.round_money(v_expected) then
    raise exception 'Received amount % is less than the requested amount % for payment %',
      p_amount_received, v_expected, v_payment.payment_number
      using errcode = 'check_violation';
  end if;

  update public.payments
  set status = 'successful',
      provider_reference = coalesce(p_provider_reference, provider_reference),
      amount_received = coalesce(p_amount_received, v_expected),
      confirmed_at = coalesce(p_confirmed_at, now()),
      confirmed_by = coalesce(auth.uid(), confirmed_by),
      metadata = coalesce(metadata, '{}'::jsonb) || coalesce(p_metadata, '{}'::jsonb)
  where id = p_payment_id
  returning * into v_payment;

  -- Allocate against the sale (once).
  insert into public.payment_allocations (payment_id, sale_id, amount, allocated_by)
  values (v_payment.id, v_payment.sale_id, v_payment.amount, coalesce(auth.uid(), v_payment.recorded_by))
  on conflict (payment_id, sale_id) do nothing;

  select coalesce(sum(amount), 0) into v_allocated
  from public.payment_allocations where sale_id = v_payment.sale_id;

  select * into v_sale from public.sales where id = v_payment.sale_id for update;

  update public.sales
  set amount_paid = public.round_money(v_allocated),
      amount_due = greatest(public.round_money(v_sale.total - v_allocated), 0),
      payment_status = case
        when public.round_money(v_allocated) >= public.round_money(v_sale.total) then 'paid'::public.sale_payment_status
        when v_allocated > 0 then 'partial'::public.sale_payment_status
        else 'unpaid'::public.sale_payment_status
      end
  where id = v_sale.id;

  -- If the sale is now covered, finalise it (deducts stock exactly once).
  if public.round_money(v_allocated) >= public.round_money(v_sale.total) then
    begin
      perform public.finalize_sale(v_sale.id);
    exception
      when others then
        -- The money is genuinely received and must stay recorded; the sale is
        -- left open for an operator (e.g. stock sold out in the meantime).
        raise warning 'Payment % confirmed but sale % could not be finalised: %',
          v_payment.payment_number, v_sale.sale_number, sqlerrm;
    end;
  end if;

  perform public.write_audit_log(
    'payment.confirmed', 'payment', p_payment_id::text,
    format('Payment %s confirmed (%s)', v_payment.payment_number, public.format_kes(v_payment.amount)),
    null,
    to_jsonb(v_payment),
    jsonb_build_object('provider_reference', p_provider_reference)
  );

  return v_payment;
end
$$;

-- -----------------------------------------------------------------------------
-- 4. M-Pesa STK Push attempt recording (called by the API after Daraja replies)
-- -----------------------------------------------------------------------------
create or replace function public.register_mpesa_stk_request(
  p_payment_id uuid,
  p_merchant_request_id text,
  p_checkout_request_id text,
  p_response_code text default null,
  p_response_description text default null,
  p_raw_response jsonb default null
)
returns public.payment_attempts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_attempt public.payment_attempts;
begin
  select * into v_attempt
  from public.payment_attempts
  where payment_id = p_payment_id
  order by attempt_number desc
  limit 1
  for update;

  if not found then
    raise exception 'No payment attempt exists for payment %', p_payment_id
      using errcode = 'no_data_found';
  end if;

  if v_attempt.checkout_request_id is not null then
    return v_attempt;
  end if;

  update public.payment_attempts
  set merchant_request_id = p_merchant_request_id,
      checkout_request_id = p_checkout_request_id,
      response_code = p_response_code,
      response_description = p_response_description,
      status = 'awaiting_confirmation',
      raw_response = p_raw_response,
      expires_at = now() + interval '5 minutes'
  where id = v_attempt.id
  returning * into v_attempt;

  -- The payment stays pending: sending a prompt is not receiving money.
  update public.payments
  set reference = coalesce(reference, p_checkout_request_id),
      status = 'pending',
      metadata = metadata || jsonb_build_object(
        'merchant_request_id', p_merchant_request_id,
        'checkout_request_id', p_checkout_request_id
      )
  where id = p_payment_id;

  return v_attempt;
end
$$;

create or replace function public.mark_mpesa_stk_failed(
  p_payment_id uuid,
  p_reason text,
  p_raw_response jsonb default null
)
returns public.payment_attempts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_attempt public.payment_attempts;
begin
  select * into v_attempt
  from public.payment_attempts
  where payment_id = p_payment_id
  order by attempt_number desc limit 1
  for update;

  if not found then
    raise exception 'No payment attempt exists for payment %', p_payment_id
      using errcode = 'no_data_found';
  end if;

  update public.payment_attempts
  set status = 'failed',
      result_description = p_reason,
      raw_response = coalesce(p_raw_response, raw_response)
  where id = v_attempt.id
  returning * into v_attempt;

  update public.payments
  set status = 'failed', failure_reason = p_reason
  where id = p_payment_id and status = 'pending';

  perform public.write_audit_log(
    'payment.mpesa_stk_failed', 'payment', p_payment_id::text, p_reason
  );

  return v_attempt;
end
$$;

-- -----------------------------------------------------------------------------
-- 5. Daraja callback processing (idempotent, verified)
-- -----------------------------------------------------------------------------
-- p_payload is the raw Daraja Body.stkCallback object.
-- Returns a JSON summary; duplicates return { duplicate: true } and change
-- nothing.
create or replace function public.process_mpesa_callback(
  p_payload jsonb,
  p_source_ip inet default null,
  p_verified boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_checkout_id text := p_payload -> 'Body' -> 'stkCallback' ->> 'CheckoutRequestID';
  v_merchant_id text := p_payload -> 'Body' -> 'stkCallback' ->> 'MerchantRequestID';
  v_result_code integer := nullif(p_payload -> 'Body' -> 'stkCallback' ->> 'ResultCode', '')::integer;
  v_result_desc text := p_payload -> 'Body' -> 'stkCallback' ->> 'ResultDesc';
  v_attempt public.payment_attempts;
  v_payment public.payments;
  v_callback_id uuid;
  v_metadata jsonb;
  v_receipt text;
  v_amount numeric(12,2);
  v_phone text;
  v_txn_time timestamp;
  v_item jsonb;
  v_is_duplicate boolean := false;
  v_sale public.sales;
begin
  if v_checkout_id is null then
    raise exception 'Callback payload is missing CheckoutRequestID' using errcode = 'check_violation';
  end if;

  if v_result_code is null then
    raise exception 'Callback payload is missing ResultCode' using errcode = 'check_violation';
  end if;

  -- Duplicate protection at the storage layer.
  insert into public.payment_callbacks (
    provider, event_type, checkout_request_id, merchant_request_id,
    result_code, payload, signature_valid, source_ip, processing_status
  )
  values (
    'mpesa', 'stk_callback', v_checkout_id, v_merchant_id,
    v_result_code, p_payload, p_verified, p_source_ip, 'received'
  )
  on conflict (provider, event_type, checkout_request_id, result_code)
    where checkout_request_id is not null
    do nothing
  returning id into v_callback_id;

  if v_callback_id is null then
    v_is_duplicate := true;

    select id into v_callback_id
    from public.payment_callbacks
    where provider = 'mpesa' and event_type = 'stk_callback'
      and checkout_request_id = v_checkout_id and result_code = v_result_code;

    update public.payment_callbacks
    set processing_status = 'duplicate'
    where id = v_callback_id;

    return jsonb_build_object('duplicate', true, 'checkout_request_id', v_checkout_id);
  end if;

  select * into v_attempt
  from public.payment_attempts
  where checkout_request_id = v_checkout_id
  for update;

  if not found then
    update public.payment_callbacks
    set processing_status = 'ignored',
        processing_error = 'No matching payment attempt',
        processed_at = now()
    where id = v_callback_id;

    return jsonb_build_object('matched', false, 'checkout_request_id', v_checkout_id);
  end if;

  update public.payment_callbacks
  set payment_attempt_id = v_attempt.id
  where id = v_callback_id;

  select * into v_payment from public.payments where id = v_attempt.payment_id for update;
  select * into v_sale from public.sales where id = v_attempt.sale_id;

  -- Metadata items from a successful callback.
  v_metadata := coalesce(p_payload -> 'Body' -> 'stkCallback' -> 'CallbackMetadata' -> 'Item', '[]'::jsonb);

  for v_item in select * from jsonb_array_elements(v_metadata)
  loop
    case v_item ->> 'Name'
      when 'MpesaReceiptNumber' then v_receipt := v_item ->> 'Value';
      when 'Amount' then v_amount := public.round_money((v_item ->> 'Value')::numeric);
      when 'PhoneNumber' then v_phone := public.normalize_msisdn(v_item ->> 'Value');
      when 'TransactionDate' then
        begin
          v_txn_time := to_timestamp((v_item ->> 'Value')::bigint);
        exception when others then
          v_txn_time := null;
        end;
      else
        null;
    end case;
  end loop;

  -- Already confirmed (e.g. reconciliation won the race): record and stop.
  if v_attempt.status = 'confirmed' or v_payment.status = 'successful' then
    update public.payment_callbacks
    set processing_status = 'duplicate', processed_at = now()
    where id = v_callback_id;

    return jsonb_build_object('duplicate', true, 'already_confirmed', true,
                              'checkout_request_id', v_checkout_id);
  end if;

  if v_result_code = 0 then
    ------------------------------------------------------------------------
    -- Success: validate before trusting anything.
    ------------------------------------------------------------------------
    if v_receipt is null then
      update public.payment_callbacks
      set processing_status = 'error',
          processing_error = 'Successful callback without MpesaReceiptNumber',
          processed_at = now()
      where id = v_callback_id;

      raise exception 'Successful M-Pesa callback for % has no receipt number', v_checkout_id
        using errcode = 'check_violation';
    end if;

    if v_amount is null or public.round_money(v_amount) < public.round_money(v_attempt.amount) then
      update public.payment_callbacks
      set processing_status = 'error',
          processing_error = format('Amount mismatch: callback %s, expected %s', v_amount, v_attempt.amount),
          processed_at = now()
      where id = v_callback_id;

      raise exception 'M-Pesa callback amount (%) is less than the requested amount (%)',
        v_amount, v_attempt.amount
        using errcode = 'check_violation';
    end if;

    -- Receipt numbers are globally unique: one payment, one receipt.
    if exists (
      select 1 from public.payment_attempts
      where mpesa_receipt_number = v_receipt and id <> v_attempt.id
    ) then
      update public.payment_callbacks
      set processing_status = 'error',
          processing_error = 'Receipt number already used by another attempt',
          processed_at = now()
      where id = v_callback_id;

      raise exception 'M-Pesa receipt % has already been applied to another payment', v_receipt
        using errcode = 'unique_violation';
    end if;

    update public.payment_attempts
    set status = 'confirmed',
        mpesa_receipt_number = v_receipt,
        transaction_date = coalesce(v_txn_time, now()),
        result_code = v_result_code,
        result_description = v_result_desc,
        callback_received_at = now(),
        confirmed_at = now(),
        raw_response = p_payload
    where id = v_attempt.id
    returning * into v_attempt;

    perform public.confirm_payment(
      v_attempt.payment_id,
      v_receipt,
      v_amount,
      coalesce(v_txn_time, now()),
      jsonb_build_object('mpesa_receipt', v_receipt, 'phone', v_phone)
    );

    update public.payment_callbacks
    set processing_status = 'processed', processed_at = now()
    where id = v_callback_id;

    -- Owner notification for confirmed M-Pesa money.
    perform public.enqueue_notification_event(
      p_category => 'mpesa_payment',
      p_title => 'M-Pesa payment confirmed',
      p_body => format('%s received from %s — %s',
                     public.format_kes(coalesce(v_amount, v_attempt.amount)),
                     coalesce(v_phone, 'customer'),
                     coalesce(v_sale.sale_number, 'sale')),
      p_data => jsonb_build_object(
        'payment_id', v_attempt.payment_id,
        'sale_id', v_attempt.sale_id,
        'receipt', v_receipt,
        'deep_link', format('sensei://sales/%s', v_attempt.sale_id)
      ),
      p_audience => 'owner',
      p_reference_type => 'payment',
      p_reference_id => v_attempt.payment_id,
      p_severity => 'success',
      p_amount => coalesce(v_amount, v_attempt.amount),
      p_dedupe_key => format('mpesa-confirmed:%s', v_receipt)
    );

    return jsonb_build_object(
      'success', true,
      'duplicate', v_is_duplicate,
      'payment_id', v_attempt.payment_id,
      'receipt', v_receipt,
      'amount', coalesce(v_amount, v_attempt.amount)
    );
  else
    ------------------------------------------------------------------------
    -- Failure / cancellation: never infer success from a timeout.
    ------------------------------------------------------------------------
    update public.payment_attempts
    set status = case
          when v_result_code = 1032 then 'cancelled'::public.payment_attempt_status
          when v_result_code = 1037 then 'timed_out'::public.payment_attempt_status
          else 'failed'::public.payment_attempt_status
        end,
        result_code = v_result_code,
        result_description = v_result_desc,
        callback_received_at = now(),
        raw_response = p_payload
    where id = v_attempt.id;

    update public.payments
    set status = case
          when v_result_code = 1032 then 'cancelled'::public.payment_status
          else 'failed'::public.payment_status
        end,
        failure_reason = v_result_desc
    where id = v_attempt.payment_id and status = 'pending';

    update public.payment_callbacks
    set processing_status = 'processed', processed_at = now()
    where id = v_callback_id;

    perform public.write_audit_log(
      'payment.mpesa_failed', 'payment', v_attempt.payment_id::text,
      format('M-Pesa result %s: %s', v_result_code, v_result_desc),
      null,
      jsonb_build_object('result_code', v_result_code, 'result_description', v_result_desc)
    );

    return jsonb_build_object(
      'success', false,
      'result_code', v_result_code,
      'result_description', v_result_desc,
      'payment_id', v_attempt.payment_id
    );
  end if;
end
$$;

comment on function public.process_mpesa_callback is
  'Idempotent Safaricom STK callback handler. Writes every callback for audit, '
  'applies a given (checkout, result) pair at most once, validates the amount and '
  'receipt number, and only then confirms the payment.';

-- -----------------------------------------------------------------------------
-- 6. Reconciliation (STK Query result applied authoritatively)
-- -----------------------------------------------------------------------------
create or replace function public.reconcile_payment_attempt(
  p_attempt_id uuid,
  p_result_code integer,
  p_result_description text,
  p_receipt_number text default null,
  p_amount numeric default null,
  p_transaction_time timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_attempt public.payment_attempts;
  v_payment public.payments;
begin
  perform public.require_role(
    array['owner', 'admin', 'manager']::public.app_role[],
    'reconcile payments'
  );

  select * into v_attempt from public.payment_attempts where id = p_attempt_id for update;
  if not found then
    raise exception 'Payment attempt not found' using errcode = 'no_data_found';
  end if;

  update public.payment_attempts
  set last_queried_at = now(),
      query_count = query_count + 1
  where id = p_attempt_id;

  if v_attempt.status = 'confirmed' then
    return jsonb_build_object('already_confirmed', true, 'attempt_id', p_attempt_id);
  end if;

  if p_result_code = 0 and p_receipt_number is not null then
    update public.payment_attempts
    set status = 'confirmed',
        mpesa_receipt_number = p_receipt_number,
        result_code = 0,
        result_description = p_result_description,
        amount = coalesce(p_amount, amount),
        transaction_date = coalesce(p_transaction_time, now()),
        confirmed_at = now()
    where id = p_attempt_id;

    select * into v_payment from public.payments where id = v_attempt.payment_id;
    perform public.confirm_payment(v_payment.id, p_receipt_number, p_amount, p_transaction_time,
                                  jsonb_build_object('reconciled', true));

    perform public.write_audit_log(
      'payment.reconciled', 'payment_attempt', p_attempt_id::text,
      format('Reconciled via STK Query: %s', p_receipt_number)
    );

    return jsonb_build_object('confirmed', true, 'receipt', p_receipt_number, 'attempt_id', p_attempt_id);
  end if;

  -- Non-zero results only close the attempt if it is definitively dead.
  if p_result_code in (1032, 1037, 1, 1001, 1019, 1025, 9999) then
    update public.payment_attempts
    set status = case when p_result_code = 1032 then 'cancelled'::public.payment_attempt_status
                      when p_result_code = 1037 then 'timed_out'::public.payment_attempt_status
                      else 'failed'::public.payment_attempt_status end,
        result_code = p_result_code,
        result_description = p_result_description
    where id = p_attempt_id;

    update public.payments
    set status = case when p_result_code = 1032 then 'cancelled'::public.payment_status
                      else 'failed'::public.payment_status end,
        failure_reason = p_result_description
    where id = v_attempt.payment_id and status = 'pending';
  end if;

  return jsonb_build_object(
    'confirmed', false,
    'result_code', p_result_code,
    'result_description', p_result_description,
    'attempt_id', p_attempt_id
  );
end
$$;

-- Attempts that need a reconciliation query (pending past their window).
create or replace function public.pending_mpesa_attempts(p_min_age_minutes integer default 3)
returns setof public.payment_attempts
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select *
  from public.payment_attempts
  where provider = 'mpesa'
    and status in ('requested', 'awaiting_confirmation')
    and checkout_request_id is not null
    and created_at < now() - make_interval(mins => p_min_age_minutes)
    and public.is_staff()
  order by created_at
$$;

-- -----------------------------------------------------------------------------
-- 7. Refunds
-- -----------------------------------------------------------------------------
create or replace function public.process_refund(
  p_sale_id uuid,
  p_amount numeric,
  p_method public.payment_method,
  p_reason text,
  p_items jsonb default '[]'::jsonb,
  p_restock boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid;
  v_sale public.sales;
  v_refund public.refunds;
  v_refunded numeric(12,2) := 0;
  v_item jsonb;
  v_sale_item public.sale_items;
  v_qty numeric(14,3);
  v_line_amount numeric(12,2);
  v_payment public.payments;
  v_total_refunded numeric(12,2);
  v_alloc numeric(12,2);
begin
  v_uid := public.require_role(
    array['owner', 'admin', 'manager']::public.app_role[],
    'process refunds'
  );

  if p_amount is null or p_amount <= 0 then
    raise exception 'Refund amount must be greater than zero' using errcode = 'check_violation';
  end if;
  if p_reason is null or char_length(trim(p_reason)) = 0 then
    raise exception 'A refund reason is required' using errcode = 'check_violation';
  end if;

  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale not found' using errcode = 'no_data_found';
  end if;
  if v_sale.status not in ('completed', 'partially_refunded') then
    raise exception 'Only completed sales can be refunded (status %)', v_sale.status
      using errcode = 'check_violation';
  end if;

  select coalesce(sum(amount), 0) into v_total_refunded
  from public.refunds where sale_id = p_sale_id and status = 'successful';

  if public.round_money(v_total_refunded + p_amount) > public.round_money(v_sale.amount_paid) then
    raise exception 'Refund of % exceeds the refundable amount of %',
      p_amount, public.round_money(v_sale.amount_paid - v_total_refunded)
      using errcode = 'check_violation';
  end if;

  insert into public.refunds (
    refund_number, sale_id, amount, method, reason, status,
    restock_items, requested_by, approved_by, approved_at,
    processed_by, processed_at
  )
  values (
    public.next_document_number('REF', 'REF'), p_sale_id, p_amount, p_method, p_reason,
    'successful', p_restock, v_uid, v_uid, now(), v_uid, now()
  )
  returning * into v_refund;

  -- Optional itemised refund with restocking.
  if jsonb_typeof(p_items) = 'array' then
    for v_item in select * from jsonb_array_elements(p_items)
    loop
      select * into v_sale_item from public.sale_items
      where id = (v_item ->> 'sale_item_id')::uuid and sale_id = p_sale_id;

      if not found then
        raise exception 'Sale item % does not belong to sale %',
          v_item ->> 'sale_item_id', p_sale_id using errcode = 'check_violation';
      end if;

      v_qty := coalesce((v_item ->> 'quantity')::numeric, 0);
      if v_qty <= 0 or v_qty > v_sale_item.quantity then
        raise exception 'Invalid refund quantity % for item %', v_qty, v_sale_item.description
          using errcode = 'check_violation';
      end if;

      v_line_amount := public.round_money(v_qty * v_sale_item.unit_price
                        - (v_sale_item.discount_amount * v_qty / nullif(v_sale_item.quantity, 0)));
      v_refunded := v_refunded + v_line_amount;

      insert into public.refund_items (refund_id, sale_item_id, quantity, amount, restocked)
      values (v_refund.id, v_sale_item.id, v_qty, v_line_amount, p_restock and v_sale_item.item_kind = 'product');

      if p_restock and v_sale_item.item_kind = 'product' and v_sale_item.product_id is not null then
        perform public.apply_stock_movement(
          v_sale_item.product_id,
          'customer_return',
          v_qty,
          v_sale_item.unit_cost,
          'refund',
          v_refund.id,
          format('Refund %s', v_refund.refund_number),
          p_reason,
          format('refund:%s:%s', v_refund.id, v_sale_item.id)
        );
      end if;
    end loop;
  end if;

  -- Reduce the original successful payments (oldest first) by the refunded amount.
  declare
    v_remaining_refund numeric(12,2) := public.round_money(p_amount);
    v_take numeric(12,2);
  begin
    for v_payment in
      select * from public.payments
      where sale_id = p_sale_id and status = 'successful'
      order by created_at
      for update
    loop
      exit when v_remaining_refund <= 0;

      v_take := least(public.round_money(v_payment.amount - v_payment.refunded_amount), v_remaining_refund);
      if v_take <= 0 then
        continue;
      end if;

      v_remaining_refund := public.round_money(v_remaining_refund - v_take);

      update public.payments
      set refunded_amount = public.round_money(refunded_amount + v_take),
          status = case when public.round_money(refunded_amount + v_take) >= amount
                        then 'refunded'::public.payment_status else status end
      where id = v_payment.id;
    end loop;
  end;

  update public.sales
  set status = case
        when public.round_money(v_total_refunded + p_amount) >= public.round_money(amount_paid)
          then 'refunded'::public.sale_status
        else 'partially_refunded'::public.sale_status
      end,
      payment_status = case
        when public.round_money(v_total_refunded + p_amount) >= public.round_money(amount_paid)
          then 'refunded'::public.sale_payment_status
        else payment_status
      end
  where id = p_sale_id;

  -- Cash refunds leave the drawer.
  if p_method = 'cash' then
    declare
      v_session public.cash_sessions;
    begin
      v_session := public.ensure_open_cash_session(v_uid);
      perform public.record_cash_movement(
        v_session.id, 'refund_cash_out', -1 * p_amount, 'refund', v_refund.id,
        format('Refund %s', v_refund.refund_number)
      );
      update public.cash_sessions
      set total_refunds = total_refunds + p_amount
      where id = v_session.id;
    end;
  end if;

  perform public.post_refund_journal(v_refund.id);

  perform public.write_audit_log(
    'refund.processed', 'refund', v_refund.id::text,
    format('Refund %s of %s on sale %s', v_refund.refund_number,
           public.format_kes(p_amount), v_sale.sale_number),
    null, to_jsonb(v_refund),
    jsonb_build_object('reason', p_reason)
  );

  perform public.enqueue_notification_event(
    p_category => 'refund',
    p_title => 'Refund processed',
    p_body => format('%s refunded on %s (%s)', public.format_kes(p_amount),
                   v_sale.sale_number, p_method),
    p_data => jsonb_build_object('refund_id', v_refund.id, 'sale_id', p_sale_id,
                               'deep_link', format('sensei://sales/%s', p_sale_id)),
    p_audience => 'owner',
    p_reference_type => 'refund',
    p_reference_id => v_refund.id,
    p_severity => 'warning',
    p_amount => p_amount,
    p_dedupe_key => format('refund-processed:%s', v_refund.id)
  );

  return jsonb_build_object(
    'refund_id', v_refund.id,
    'refund_number', v_refund.refund_number,
    'amount', p_amount,
    'status', v_refund.status
  );
end
$$;


-- =============================================================================
-- 202611280010_accounting_functions.sql
-- =============================================================================
-- =============================================================================
-- 202611280010_accounting_functions.sql
-- -----------------------------------------------------------------------------
-- Double-entry posting for every financial event in the business.
--
-- post_journal_entry() is the only writer of journal_entries / ledger_entries.
-- It refuses to post an entry whose debits and credits do not balance, and a
-- unique index guarantees one posting per business document.
--
-- Money movement matrix used below:
--   cash sale          Dr Cash                     Cr Product/Service Revenue
--   mpesa/card/bank    Dr Clearing                 Cr Product/Service Revenue
--   discount           Dr Sales Discounts          (same entry, debit side)
--   credit sale        Dr Accounts Receivable      Cr Revenue
--   COGS at completion Dr COGS                     Cr Inventory Asset
--   refund             Dr Sales Returns & Refunds  Cr Cash/Clearing/AR
--                      Dr Inventory Asset          Cr COGS (restocked items)
--   expense            Dr Expense account          Cr Cash/Clearing/Bank
--   supplier goods     Dr Inventory Asset          Cr Accounts Payable
--   supplier payment   Dr Accounts Payable         Cr Cash/Bank/Clearing
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The posting primitive
-- -----------------------------------------------------------------------------
create or replace function public.post_journal_entry(
  p_description text,
  p_lines jsonb,
  p_reference_type text default null,
  p_reference_id uuid default null,
  p_entry_date date default null,
  p_metadata jsonb default '{}'::jsonb
)
returns public.journal_entries
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_entry public.journal_entries;
  v_line jsonb;
  v_account public.accounts;
  v_debit numeric(12,2) := 0;
  v_credit numeric(12,2) := 0;
  v_total_debit numeric(12,2) := 0;
  v_total_credit numeric(12,2) := 0;
  v_count integer := 0;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then
    raise exception 'A journal entry requires at least two lines' using errcode = 'check_violation';
  end if;

  -- Posting must be idempotent per business document.
  if p_reference_type is not null and p_reference_id is not null then
    select * into v_entry
    from public.journal_entries
    where reference_type = p_reference_type and reference_id = p_reference_id and status = 'posted';

    if found then
      return v_entry;
    end if;
  end if;

  insert into public.journal_entries (
    entry_number, entry_date, description, reference_type, reference_id,
    status, posted_by, posted_at, metadata
  )
  values (
    public.next_document_number('JV', 'JV', to_char(coalesce(p_entry_date, public.local_date()), 'YYYYMM')),
    coalesce(p_entry_date, public.local_date()),
    p_description, p_reference_type, p_reference_id,
    -- Inserted as a draft so the "posted entries must balance" constraint can be
    -- satisfied by the totals computed below, then promoted atomically.
    'draft', auth.uid(), now(), coalesce(p_metadata, '{}'::jsonb)
  )
  returning * into v_entry;

  for v_line in select * from jsonb_array_elements(p_lines)
  loop
    if (v_line ->> 'account_code') is null then
      raise exception 'Every journal line needs an account_code' using errcode = 'check_violation';
    end if;

    select * into v_account
    from public.accounts
    where code = v_line ->> 'account_code' and is_active;

    if not found then
      raise exception 'Account code % not found or inactive', v_line ->> 'account_code'
        using errcode = 'no_data_found';
    end if;

    v_debit := public.round_money(coalesce(nullif(v_line ->> 'debit', '')::numeric, 0));
    v_credit := public.round_money(coalesce(nullif(v_line ->> 'credit', '')::numeric, 0));

    if v_debit = 0 and v_credit = 0 then
      continue;
    end if;

    if v_debit < 0 or v_credit < 0 then
      raise exception 'Journal amounts cannot be negative (account %)', v_account.code
        using errcode = 'check_violation';
    end if;

    if v_debit > 0 and v_credit > 0 then
      raise exception 'A journal line cannot be both a debit and a credit (account %)',
        v_account.code using errcode = 'check_violation';
    end if;

    insert into public.ledger_entries (journal_entry_id, account_id, debit, credit, description)
    values (v_entry.id, v_account.id, v_debit, v_credit, nullif(v_line ->> 'description', ''));

    v_total_debit := v_total_debit + v_debit;
    v_total_credit := v_total_credit + v_credit;
    v_count := v_count + 1;
  end loop;

  if v_count < 2 then
    raise exception 'A journal entry requires at least two non-zero lines'
      using errcode = 'check_violation';
  end if;

  if public.round_money(v_total_debit) <> public.round_money(v_total_credit) then
    raise exception 'Journal entry does not balance: debits % vs credits %',
      v_total_debit, v_total_credit
      using errcode = 'check_violation';
  end if;

  update public.journal_entries
  set total_debit = v_total_debit,
      total_credit = v_total_credit,
      status = 'posted'
  where id = v_entry.id
  returning * into v_entry;

  return v_entry;
end
$$;

comment on function public.post_journal_entry is
  'Balanced double-entry posting. Rejects unbalanced entries and never posts the '
  'same business document twice.';

-- -----------------------------------------------------------------------------
-- 2. Sale posting (revenue, discounts, receivables, COGS)
-- -----------------------------------------------------------------------------
create or replace function public.post_sale_journal(p_sale_id uuid)
returns public.journal_entries
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sale public.sales;
  v_lines jsonb := '[]'::jsonb;
  v_product_revenue numeric(12,2) := 0;
  v_service_revenue numeric(12,2) := 0;
  v_cogs numeric(12,2) := 0;
  v_discount numeric(12,2);
  v_cash numeric(12,2) := 0;
  v_mpesa numeric(12,2) := 0;
  v_card numeric(12,2) := 0;
  v_bank numeric(12,2) := 0;
  v_credit numeric(12,2) := 0;
  v_gross numeric(12,2);
  v_entry public.journal_entries;
begin
  select * into v_sale from public.sales where id = p_sale_id;
  if not found then
    raise exception 'Sale not found' using errcode = 'no_data_found';
  end if;

  -- Revenue split by line kind.
  select
    coalesce(sum(line_total) filter (where item_kind = 'product'), 0),
    coalesce(sum(line_total) filter (where item_kind = 'service'), 0),
    coalesce(sum(line_cost) filter (where item_kind = 'product'), 0)
  into v_product_revenue, v_service_revenue, v_cogs
  from public.sale_items
  where sale_id = p_sale_id;

  -- Deterministic discount allocation: reduce product revenue by the discount.
  v_discount := public.round_money(v_sale.discount_total);
  v_gross := public.round_money(v_product_revenue + v_service_revenue);
  if v_gross <> public.round_money(v_sale.total) and v_discount = 0 then
    -- Defensive: keep the ledger tied to the sale total.
    v_discount := public.round_money(v_gross - v_sale.total);
  end if;

  -- Payments by instrument (successful only).
  select
    coalesce(sum(amount) filter (where method = 'cash'), 0),
    coalesce(sum(amount) filter (where method = 'mpesa'), 0),
    coalesce(sum(amount) filter (where method = 'card'), 0),
    coalesce(sum(amount) filter (where method = 'bank_transfer'), 0),
    coalesce(sum(amount) filter (where method = 'customer_credit'), 0)
  into v_cash, v_mpesa, v_card, v_bank, v_credit
  from public.payments
  where sale_id = p_sale_id and status = 'successful';

  v_lines := v_lines || jsonb_build_array(
    jsonb_build_object('account_code', '1000', 'debit', v_cash, 'description', 'Cash received'),
    jsonb_build_object('account_code', '1010', 'debit', v_mpesa, 'description', 'M-Pesa received'),
    jsonb_build_object('account_code', '1020', 'debit', v_card, 'description', 'Card received'),
    jsonb_build_object('account_code', '1030', 'debit', v_bank, 'description', 'Bank transfer received'),
    jsonb_build_object('account_code', '1100', 'debit', v_credit, 'description', 'Customer credit extended'),
    jsonb_build_object('account_code', '4000', 'credit', v_product_revenue, 'description', 'Product revenue'),
    jsonb_build_object('account_code', '4010', 'credit', v_service_revenue, 'description', 'Service revenue'),
    jsonb_build_object('account_code', '4100', 'debit', v_discount, 'description', 'Discounts granted')
  );

  -- Reconcile rounding so the entry always balances against confirmed money.
  declare
    v_debits numeric(12,2) := public.round_money(v_cash + v_mpesa + v_card + v_bank + v_credit + v_discount);
    v_credits numeric(12,2) := public.round_money(v_product_revenue + v_service_revenue);
    v_diff numeric(12,2) := public.round_money(v_debits - v_credits);
  begin
    if v_diff <> 0 then
      -- Attribute any residual to product revenue (never invent money).
      v_lines := v_lines || jsonb_build_array(
        jsonb_build_object('account_code', '4000',
                           case when v_diff > 0 then 'credit' else 'debit' end, abs(v_diff),
                           'description', 'Rounding reconciliation')
      );
    end if;
  end;

  -- COGS with matching inventory reduction.
  if v_cogs > 0 then
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object('account_code', '5000', 'debit', v_cogs, 'description', 'Cost of goods sold'),
      jsonb_build_object('account_code', '1040', 'credit', v_cogs, 'description', 'Inventory consumed')
    );
  end if;

  v_entry := public.post_journal_entry(
    p_description => format('Sale %s', v_sale.sale_number),
    p_lines => v_lines,
    p_reference_type => 'sale',
    p_reference_id => p_sale_id,
    p_entry_date => public.local_date(v_sale.created_at),
    p_metadata => jsonb_build_object('sale_number', v_sale.sale_number, 'cashier_id', v_sale.cashier_id)
  );

  return v_entry;
end
$$;

-- -----------------------------------------------------------------------------
-- 3. Refund posting
-- -----------------------------------------------------------------------------
create or replace function public.post_refund_journal(p_refund_id uuid)
returns public.journal_entries
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_refund public.refunds;
  v_sale public.sales;
  v_lines jsonb;
  v_restock_cost numeric(12,2) := 0;
begin
  select * into v_refund from public.refunds where id = p_refund_id;
  if not found then
    raise exception 'Refund not found' using errcode = 'no_data_found';
  end if;

  select * into v_sale from public.sales where id = v_refund.sale_id;

  select coalesce(sum(ri.quantity * si.unit_cost), 0) into v_restock_cost
  from public.refund_items ri
  join public.sale_items si on si.id = ri.sale_item_id
  where ri.refund_id = p_refund_id and ri.restocked;

  v_lines := jsonb_build_array(
    jsonb_build_object('account_code', '4200', 'debit', v_refund.amount,
                       'description', format('Refund %s', v_refund.refund_number)),
    jsonb_build_object(
      'account_code',
      case v_refund.method
        when 'cash' then '1000'
        when 'mpesa' then '1010'
        when 'card' then '1020'
        when 'bank_transfer' then '1030'
        else '1100'
      end,
      'credit', v_refund.amount,
      'description', format('Refund paid by %s', v_refund.method)
    )
  );

  if v_restock_cost > 0 then
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object('account_code', '1040', 'debit', public.round_money(v_restock_cost),
                         'description', 'Inventory returned to stock'),
      jsonb_build_object('account_code', '5000', 'credit', public.round_money(v_restock_cost),
                         'description', 'COGS reversed on return')
    );
  end if;

  return public.post_journal_entry(
    p_description => format('Refund %s for sale %s', v_refund.refund_number, v_sale.sale_number),
    p_lines => v_lines,
    p_reference_type => 'refund',
    p_reference_id => p_refund_id,
    p_entry_date => public.local_date(v_refund.created_at),
    p_metadata => jsonb_build_object('sale_number', v_sale.sale_number)
  );
end
$$;

-- -----------------------------------------------------------------------------
-- 4. Expense posting
-- -----------------------------------------------------------------------------
create or replace function public.post_expense_journal(p_expense_id uuid)
returns public.journal_entries
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_expense public.expenses;
  v_account_code text;
  v_credit_code text;
begin
  select * into v_expense from public.expenses where id = p_expense_id;
  if not found then
    raise exception 'Expense not found' using errcode = 'no_data_found';
  end if;

  select coalesce(a.code, '6990') into v_account_code
  from public.expense_categories ec
  left join public.accounts a on a.id = ec.account_id
  where ec.id = v_expense.category_id;

  v_credit_code := case v_expense.payment_method
    when 'cash' then '1000'
    when 'mpesa' then '1010'
    when 'card' then '1020'
    when 'bank_transfer' then '1030'
    else '1000'
  end;

  return public.post_journal_entry(
    p_description => format('Expense %s: %s', v_expense.expense_number, v_expense.description),
    p_lines => jsonb_build_array(
      jsonb_build_object('account_code', coalesce(v_account_code, '6990'), 'debit', v_expense.amount,
                         'description', v_expense.description),
      jsonb_build_object('account_code', v_credit_code, 'credit', v_expense.amount,
                         'description', format('Paid by %s', v_expense.payment_method))
    ),
    p_reference_type => 'expense',
    p_reference_id => p_expense_id,
    p_entry_date => v_expense.expense_date
  );
end
$$;

-- -----------------------------------------------------------------------------
-- 5. Supplier payment posting
-- -----------------------------------------------------------------------------
create or replace function public.post_supplier_payment(p_supplier_payment_id uuid)
returns public.journal_entries
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment public.supplier_payments;
  v_credit_code text;
begin
  select * into v_payment from public.supplier_payments where id = p_supplier_payment_id;
  if not found then
    raise exception 'Supplier payment not found' using errcode = 'no_data_found';
  end if;

  v_credit_code := case v_payment.payment_method
    when 'cash' then '1000'
    when 'mpesa' then '1010'
    when 'card' then '1020'
    when 'bank_transfer' then '1030'
    when 'cheque' then '1030'
    else '1000'
  end;

  return public.post_journal_entry(
    p_description => format('Supplier payment %s', v_payment.payment_number),
    p_lines => jsonb_build_array(
      jsonb_build_object('account_code', '2000', 'debit', v_payment.amount,
                         'description', 'Supplier payable settled'),
      jsonb_build_object('account_code', v_credit_code, 'credit', v_payment.amount,
                         'description', format('Paid by %s', v_payment.payment_method))
    ),
    p_reference_type => 'supplier_payment',
    p_reference_id => p_supplier_payment_id,
    p_entry_date => public.local_date(v_payment.paid_at)
  );
end
$$;

-- -----------------------------------------------------------------------------
-- 6. Inventory opening balance posting
-- -----------------------------------------------------------------------------
create or replace function public.post_opening_inventory_journal(
  p_amount numeric,
  p_description text default 'Opening inventory'
)
returns public.journal_entries
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'Opening inventory value must be greater than zero'
      using errcode = 'check_violation';
  end if;

  return public.post_journal_entry(
    p_description => p_description,
    p_lines => jsonb_build_array(
      jsonb_build_object('account_code', '1040', 'debit', p_amount, 'description', 'Inventory on hand'),
      jsonb_build_object('account_code', '3000', 'credit', p_amount, 'description', 'Owner contribution')
    ),
    p_reference_type => 'opening_inventory',
    p_reference_id => gen_random_uuid()
  );
end
$$;

-- -----------------------------------------------------------------------------
-- 7. Cash session reconciliation
-- -----------------------------------------------------------------------------
create or replace function public.close_cash_session(
  p_cash_session_id uuid,
  p_counted_cash numeric,
  p_notes text default null
)
returns public.cash_sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.cash_sessions;
  v_expected numeric(12,2);
begin
  select * into v_session from public.cash_sessions where id = p_cash_session_id for update;
  if not found then
    raise exception 'Cash session not found' using errcode = 'no_data_found';
  end if;

  if v_session.cashier_id <> v_uid then
    perform public.require_role(
      array['owner', 'admin', 'manager']::public.app_role[],
      'close another cashier''s session'
    );
  end if;

  if v_session.status <> 'open' then
    raise exception 'Cash session % is not open', v_session.session_number
      using errcode = 'check_violation';
  end if;

  v_expected := public.round_money(
    v_session.opening_float + coalesce((
      select sum(amount) from public.cash_movements
      where cash_session_id = p_cash_session_id
        and movement_type in ('sale_cash_in', 'cash_in', 'opening_float')
    ), 0) - coalesce((
      select abs(sum(amount)) from public.cash_movements
      where cash_session_id = p_cash_session_id
        and movement_type in ('refund_cash_out', 'expense_cash_out', 'cash_out', 'cash_drop')
    ), 0)
  );

  update public.cash_sessions
  set status = 'closed',
      closed_at = now(),
      expected_cash = v_expected,
      counted_cash = p_counted_cash,
      variance = public.round_money(p_counted_cash - v_expected),
      notes = coalesce(p_notes, notes)
  where id = p_cash_session_id
  returning * into v_session;

  perform public.write_audit_log(
    'cash_session.closed', 'cash_session', p_cash_session_id::text,
    format('Session %s closed. Expected %s, counted %s, variance %s',
      v_session.session_number, v_expected, p_counted_cash, v_session.variance),
    null, to_jsonb(v_session)
  );

  if abs(v_session.variance) >= 1 then
    perform public.enqueue_notification_event(
      p_category => 'system',
      p_title => 'Cash variance at session close',
      p_body => format('Session %s closed with a variance of %s (expected %s, counted %s).',
        v_session.session_number, public.format_kes(v_session.variance),
        public.format_kes(v_expected), public.format_kes(p_counted_cash)),
      p_data => jsonb_build_object('cash_session_id', p_cash_session_id),
      p_audience => 'owner',
      p_reference_type => 'cash_session',
      p_reference_id => p_cash_session_id,
      p_severity => 'warning',
      p_amount => v_session.variance,
      p_dedupe_key => format('cash-variance:%s', p_cash_session_id)
    );
  end if;

  return v_session;
end
$$;

-- -----------------------------------------------------------------------------
-- 8. Trial balance and financial summary primitives
-- -----------------------------------------------------------------------------
create or replace function public.account_balances(
  p_from date default null,
  p_to date default null
)
returns table (
  account_id uuid,
  code text,
  name text,
  account_type public.account_type,
  total_debit numeric,
  total_credit numeric,
  balance numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    a.id,
    a.code,
    a.name,
    a.account_type,
    coalesce(sum(le.debit), 0)::numeric(12,2),
    coalesce(sum(le.credit), 0)::numeric(12,2),
    case
      when a.normal_balance = 'debit'
        then coalesce(sum(le.debit), 0) - coalesce(sum(le.credit), 0)
      else coalesce(sum(le.credit), 0) - coalesce(sum(le.debit), 0)
    end::numeric(12,2)
  from public.accounts a
  left join public.ledger_entries le on le.account_id = a.id
  left join public.journal_entries je on je.id = le.journal_entry_id
    and je.status = 'posted'
    and (p_from is null or je.entry_date >= p_from)
    and (p_to is null or je.entry_date <= p_to)
  where a.is_active and public.can_view_financials()
  group by a.id, a.code, a.name, a.account_type, a.normal_balance
  order by a.code
$$;

create or replace function public.verify_ledger_balance()
returns table (journal_entry_id uuid, entry_number text, total_debit numeric, total_credit numeric, difference numeric)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    je.id,
    je.entry_number,
    coalesce(sum(le.debit), 0)::numeric(12,2),
    coalesce(sum(le.credit), 0)::numeric(12,2),
    (coalesce(sum(le.debit), 0) - coalesce(sum(le.credit), 0))::numeric(12,2)
  from public.journal_entries je
  left join public.ledger_entries le on le.journal_entry_id = je.id
  where je.status = 'posted'
  group by je.id, je.entry_number
  having public.round_money(coalesce(sum(le.debit), 0)) <> public.round_money(coalesce(sum(le.credit), 0))
$$;

-- -----------------------------------------------------------------------------
-- 9. Reversal support
-- -----------------------------------------------------------------------------
create or replace function public.reverse_journal_entry(
  p_journal_entry_id uuid,
  p_reason text
)
returns public.journal_entries
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_original public.journal_entries;
  v_lines jsonb := '[]'::jsonb;
  v_line record;
  v_reversal public.journal_entries;
begin
  perform public.require_role(
    array['owner', 'admin']::public.app_role[],
    'reverse a journal entry'
  );

  select * into v_original from public.journal_entries where id = p_journal_entry_id;
  if not found then
    raise exception 'Journal entry not found' using errcode = 'no_data_found';
  end if;
  if v_original.status <> 'posted' then
    raise exception 'Only posted entries can be reversed' using errcode = 'check_violation';
  end if;

  for v_line in
    select a.code, le.debit, le.credit, le.description
    from public.ledger_entries le
    join public.accounts a on a.id = le.account_id
    where le.journal_entry_id = p_journal_entry_id
  loop
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'account_code', v_line.code,
      'debit', v_line.credit,
      'credit', v_line.debit,
      'description', coalesce(v_line.description, '') || ' (reversal)'
    ));
  end loop;

  v_reversal := public.post_journal_entry(
    p_description => format('Reversal of %s: %s', v_original.entry_number, p_reason),
    p_lines => v_lines,
    p_reference_type => 'journal_reversal',
    p_reference_id => p_journal_entry_id,
    p_metadata => jsonb_build_object('reversed_entry', v_original.entry_number)
  );

  update public.journal_entries
  set status = 'reversed', reversed_entry_id = v_reversal.id
  where id = p_journal_entry_id;

  perform public.write_audit_log(
    'accounting.reversed', 'journal_entry', p_journal_entry_id::text,
    format('Reversed %s: %s', v_original.entry_number, p_reason)
  );

  return v_reversal;
end
$$;


-- =============================================================================
-- 202611280011_rls_completion.sql
-- =============================================================================
-- =============================================================================
-- 202611280011_rls_completion.sql
-- -----------------------------------------------------------------------------
-- Complete row level security.
--
-- Principles applied to every table:
--   * RLS is enabled (migration 1-6) and there is no permissive fallback.
--   * Reads are scoped by role; writes are far more restrictive than reads.
--   * Financial documents (sales, payments, ledger, refunds, receipts) and the
--     stock ledger are written ONLY by SECURITY DEFINER functions. Direct client
--     INSERT/UPDATE is denied, so the trusted code path cannot be bypassed.
--   * An employee sees own profile, assigned jobs and own notifications only.
--   * A cashier can operate the POS (through RPC) but cannot alter catalogue
--     prices, approve expenses, see the ledger or change roles.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Explicit grants. RLS decides *which rows*; grants decide *which verbs*.
-- -----------------------------------------------------------------------------
do $$
declare
  t record;
  fn record;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and c.relname not like 'pg_%'
  loop
    execute format('revoke all on table public.%I from anon', t.relname);
    execute format('grant select on table public.%I to authenticated', t.relname);
  end loop;

  -- Business RPCs: authenticated only (never anon).
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
  loop
    execute format('revoke all on function %s from public, anon', fn.sig);
    execute format('grant execute on function %s to authenticated, service_role', fn.sig);
  end loop;
end
$$;

-- Column level hardening: nothing privileged lives in public.profiles today.
-- (Supabase keeps password hashes in auth.users, which is never exposed.)
revoke select on public.document_counters from authenticated;
grant select on public.document_counters to authenticated;

-- -----------------------------------------------------------------------------
-- 1. Identity and configuration
-- -----------------------------------------------------------------------------
drop policy if exists profiles_admin_write on public.profiles;
create policy profiles_admin_write on public.profiles
  for update to authenticated
  using (public.is_admin_or_above() and role <> 'owner')
  with check (public.is_admin_or_above() and role <> 'owner');

drop policy if exists profiles_owner_delete on public.profiles;
create policy profiles_owner_delete on public.profiles
  for delete to authenticated
  using (public.is_owner());

drop policy if exists business_settings_insert_owner on public.business_settings;
create policy business_settings_insert_owner on public.business_settings
  for insert to authenticated with check (public.is_owner());

drop policy if exists system_settings_write_owner on public.system_settings;
create policy system_settings_write_owner on public.system_settings
  for all to authenticated
  using (public.is_owner())
  with check (public.is_owner());

-- Audit logs are append-only and readable by administrators only.
drop policy if exists audit_logs_no_client_update on public.audit_logs;
create policy audit_logs_no_client_update on public.audit_logs
  for update to authenticated using (false) with check (false);

drop policy if exists audit_logs_no_client_delete on public.audit_logs;
create policy audit_logs_no_client_delete on public.audit_logs
  for delete to authenticated using (false);

-- -----------------------------------------------------------------------------
-- 2. Inventory: catalogue managed by managers, ledger by functions
-- -----------------------------------------------------------------------------
drop policy if exists categories_write on public.categories;
create policy categories_write on public.categories
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists units_write on public.units;
create policy units_write on public.units
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists products_insert on public.products;
create policy products_insert on public.products
  for insert to authenticated
  with check (public.can_operate_pos());

drop policy if exists products_update on public.products;
create policy products_update on public.products
  for update to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists products_delete on public.products;
create policy products_delete on public.products
  for delete to authenticated
  using (public.is_admin_or_above());

drop policy if exists product_barcodes_write on public.product_barcodes;
create policy product_barcodes_write on public.product_barcodes
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

-- Stock ledger: read-only for staff. Movement inserts happen only inside
-- SECURITY DEFINER functions (the policies below are intentionally absent for
-- inserts by clients).
drop policy if exists stock_movements_insert on public.stock_movements;
create policy stock_movements_insert on public.stock_movements
  for insert to authenticated
  with check (false);

drop policy if exists stock_movements_no_update on public.stock_movements;
create policy stock_movements_no_update on public.stock_movements
  for update to authenticated using (false) with check (false);

drop policy if exists stock_counts_write on public.stock_counts;
create policy stock_counts_write on public.stock_counts
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists stock_count_items_write on public.stock_count_items;
create policy stock_count_items_write on public.stock_count_items
  for all to authenticated
  using (public.can_operate_pos())
  with check (public.can_operate_pos());

-- -----------------------------------------------------------------------------
-- 3. Purchasing
-- -----------------------------------------------------------------------------
drop policy if exists suppliers_write on public.suppliers;
create policy suppliers_write on public.suppliers
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists purchase_orders_write on public.purchase_orders;
create policy purchase_orders_write on public.purchase_orders
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists purchase_order_items_write on public.purchase_order_items;
create policy purchase_order_items_write on public.purchase_order_items
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists goods_receipts_write on public.goods_receipts;
create policy goods_receipts_write on public.goods_receipts
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists goods_receipt_items_write on public.goods_receipt_items;
create policy goods_receipt_items_write on public.goods_receipt_items
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists supplier_payments_write on public.supplier_payments;
create policy supplier_payments_write on public.supplier_payments
  for all to authenticated
  using (public.is_admin_or_above())
  with check (public.is_admin_or_above());

-- -----------------------------------------------------------------------------
-- 4. Customers
-- -----------------------------------------------------------------------------
drop policy if exists customers_insert on public.customers;
create policy customers_insert on public.customers
  for insert to authenticated
  with check (public.can_operate_pos());

drop policy if exists customers_update on public.customers;
create policy customers_update on public.customers
  for update to authenticated
  using (public.can_operate_pos())
  with check (public.can_operate_pos());

drop policy if exists customers_delete on public.customers;
create policy customers_delete on public.customers
  for delete to authenticated
  using (public.is_admin_or_above());

-- -----------------------------------------------------------------------------
-- 5. Sales, payments, refunds, receipts, cash
--    Commercial documents are written exclusively through SECURITY DEFINER RPCs.
-- -----------------------------------------------------------------------------
drop policy if exists sales_no_client_insert on public.sales;
create policy sales_no_client_insert on public.sales
  for insert to authenticated with check (false);

drop policy if exists sales_no_client_update on public.sales;
create policy sales_no_client_update on public.sales
  for update to authenticated using (false) with check (false);

drop policy if exists sales_no_client_delete on public.sales;
create policy sales_no_client_delete on public.sales
  for delete to authenticated using (false);

drop policy if exists sale_items_no_client_write on public.sale_items;
create policy sale_items_no_client_write on public.sale_items
  for all to authenticated using (false) with check (false);

drop policy if exists payments_no_client_write on public.payments;
create policy payments_no_client_write on public.payments
  for all to authenticated using (false) with check (false);

drop policy if exists payment_attempts_no_client_write on public.payment_attempts;
create policy payment_attempts_no_client_write on public.payment_attempts
  for all to authenticated using (false) with check (false);

drop policy if exists payment_allocations_no_client_write on public.payment_allocations;
create policy payment_allocations_no_client_write on public.payment_allocations
  for all to authenticated using (false) with check (false);

drop policy if exists payment_callbacks_no_client_write on public.payment_callbacks;
create policy payment_callbacks_no_client_write on public.payment_callbacks
  for all to authenticated using (false) with check (false);

drop policy if exists refunds_no_client_write on public.refunds;
create policy refunds_no_client_write on public.refunds
  for all to authenticated using (false) with check (false);

drop policy if exists refund_items_no_client_write on public.refund_items;
create policy refund_items_no_client_write on public.refund_items
  for all to authenticated using (false) with check (false);

drop policy if exists receipts_no_client_write on public.receipts;
create policy receipts_no_client_write on public.receipts
  for all to authenticated using (false) with check (false);

drop policy if exists receipt_prints_insert on public.receipt_prints;
create policy receipt_prints_insert on public.receipt_prints
  for insert to authenticated with check (public.is_staff());

drop policy if exists cash_sessions_write on public.cash_sessions;
create policy cash_sessions_write on public.cash_sessions
  for update to authenticated
  using (public.can_view_financials())
  with check (public.can_view_financials());

drop policy if exists cash_movements_insert on public.cash_movements;
create policy cash_movements_insert on public.cash_movements
  for insert to authenticated with check (public.can_view_financials());

-- -----------------------------------------------------------------------------
-- 6. Services and operations
-- -----------------------------------------------------------------------------
drop policy if exists services_write on public.services;
create policy services_write on public.services
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists service_jobs_insert on public.service_jobs;
create policy service_jobs_insert on public.service_jobs
  for insert to authenticated with check (public.can_operate_pos());

drop policy if exists service_jobs_update on public.service_jobs;
create policy service_jobs_update on public.service_jobs
  for update to authenticated
  using (
    public.is_manager_or_above()
    or assigned_to = auth.uid()
    or received_by = auth.uid()
    or created_by = auth.uid()
  )
  with check (
    public.is_manager_or_above()
    or assigned_to = auth.uid()
    or received_by = auth.uid()
    or created_by = auth.uid()
  );

drop policy if exists service_jobs_delete on public.service_jobs;
create policy service_jobs_delete on public.service_jobs
  for delete to authenticated using (public.is_admin_or_above());

drop policy if exists service_job_items_write on public.service_job_items;
create policy service_job_items_write on public.service_job_items
  for all to authenticated
  using (public.can_operate_pos())
  with check (public.can_operate_pos());

drop policy if exists job_status_history_insert on public.job_status_history;
create policy job_status_history_insert on public.job_status_history
  for insert to authenticated with check (public.is_staff());

drop policy if exists employees_write on public.employees;
create policy employees_write on public.employees
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists shifts_write on public.shifts;
create policy shifts_write on public.shifts
  for all to authenticated
  using (public.is_admin_or_above())
  with check (public.is_admin_or_above());

drop policy if exists attendance_write on public.attendance;
create policy attendance_write on public.attendance
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists workstations_write on public.workstations;
create policy workstations_write on public.workstations
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists workstation_sessions_write on public.workstation_sessions;
create policy workstation_sessions_write on public.workstation_sessions
  for all to authenticated
  using (public.can_operate_pos())
  with check (public.can_operate_pos());

-- -----------------------------------------------------------------------------
-- 7. Finance: strictly read-only for clients
-- -----------------------------------------------------------------------------
drop policy if exists accounts_write on public.accounts;
create policy accounts_write on public.accounts
  for all to authenticated
  using (public.is_owner())
  with check (public.is_owner());

drop policy if exists journal_entries_no_client_write on public.journal_entries;
create policy journal_entries_no_client_write on public.journal_entries
  for all to authenticated using (false) with check (false);

drop policy if exists ledger_entries_no_client_write on public.ledger_entries;
create policy ledger_entries_no_client_write on public.ledger_entries
  for all to authenticated using (false) with check (false);

drop policy if exists expense_categories_write on public.expense_categories;
create policy expense_categories_write on public.expense_categories
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists expenses_insert on public.expenses;
create policy expenses_insert on public.expenses
  for insert to authenticated
  with check (public.is_manager_or_above() or recorded_by = auth.uid());

drop policy if exists expenses_update on public.expenses;
create policy expenses_update on public.expenses
  for update to authenticated
  using (public.is_manager_or_above() or (recorded_by = auth.uid() and status = 'draft'))
  with check (public.is_manager_or_above() or (recorded_by = auth.uid() and status = 'draft'));

drop policy if exists expenses_delete on public.expenses;
create policy expenses_delete on public.expenses
  for delete to authenticated
  using (public.is_owner() and status in ('draft', 'rejected'));

drop policy if exists assets_write on public.assets;
create policy assets_write on public.assets
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists maintenance_records_write on public.maintenance_records;
create policy maintenance_records_write on public.maintenance_records
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

-- -----------------------------------------------------------------------------
-- 8. Notifications: users control only their own inbox and devices
-- -----------------------------------------------------------------------------
drop policy if exists notification_events_no_client_write on public.notification_events;
create policy notification_events_no_client_write on public.notification_events
  for all to authenticated using (false) with check (false);

drop policy if exists notifications_no_client_insert on public.notifications;
create policy notifications_no_client_insert on public.notifications
  for insert to authenticated with check (false);

drop policy if exists notifications_no_client_delete on public.notifications;
create policy notifications_no_client_delete on public.notifications
  for delete to authenticated using (recipient_id = auth.uid());

drop policy if exists notification_delivery_logs_no_client_write on public.notification_delivery_logs;
create policy notification_delivery_logs_no_client_write on public.notification_delivery_logs
  for all to authenticated using (false) with check (false);

-- -----------------------------------------------------------------------------
-- 9. Employee scoping: own work only
-- -----------------------------------------------------------------------------
drop policy if exists service_jobs_employee_scope on public.service_jobs;
create policy service_jobs_employee_scope on public.service_jobs
  for select to authenticated
  using (
    public.has_min_role('cashier')
    or assigned_to = auth.uid()
    or received_by = auth.uid()
    or created_by = auth.uid()
  );

drop policy if exists sales_employee_scope on public.sales;
create policy sales_employee_scope on public.sales
  for select to authenticated
  using (
    public.has_min_role('cashier')
    or cashier_id = auth.uid()
  );

-- -----------------------------------------------------------------------------
-- 10. Storage buckets and object policies
-- -----------------------------------------------------------------------------
-- Guarded: every Supabase project has storage.buckets, but the same SQL is also used to
-- set a project up from a single pasted file, and one missing table there would abort the
-- whole script and leave a half-applied schema.
do $$
begin
  if exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values
      ('product-images', 'product-images', true, 5242880, array['image/png', 'image/jpeg', 'image/webp']),
      ('expense-receipts', 'expense-receipts', false, 10485760, array['image/png', 'image/jpeg', 'application/pdf']),
      ('business-logos', 'business-logos', true, 2097152, array['image/png', 'image/jpeg', 'image/svg+xml']),
      ('asset-documents', 'asset-documents', false, 10485760, array['image/png', 'image/jpeg', 'application/pdf']),
      ('receipt-attachments', 'receipt-attachments', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg'])
    on conflict (id) do nothing;
  end if;
end
$$;

do $$
begin
  if exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'objects') then
    if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'staff_read_product_images') then
      create policy staff_read_product_images on storage.objects
        for select to authenticated
        using (bucket_id in ('product-images', 'business-logos'));
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'managers_write_catalogue_images') then
      create policy managers_write_catalogue_images on storage.objects
        for insert to authenticated
        with check (bucket_id in ('product-images', 'business-logos') and public.is_manager_or_above());
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'managers_update_catalogue_images') then
      create policy managers_update_catalogue_images on storage.objects
        for update to authenticated
        using (bucket_id in ('product-images', 'business-logos') and public.is_manager_or_above());
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'finance_read_receipts') then
      create policy finance_read_receipts on storage.objects
        for select to authenticated
        using (
          bucket_id in ('expense-receipts', 'asset-documents', 'receipt-attachments')
          and (public.can_view_financials() or owner = auth.uid())
        );
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'staff_write_receipts') then
      create policy staff_write_receipts on storage.objects
        for insert to authenticated
        with check (
          bucket_id in ('expense-receipts', 'asset-documents', 'receipt-attachments')
          and public.is_staff()
        );
    end if;
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 11. Verification views for the security test suite
-- -----------------------------------------------------------------------------
create or replace view public.security_audit_summary as
select
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity) as tables_without_rls,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
     and not exists (select 1 from pg_policy p where p.polrelid = c.oid)) as tables_without_policies,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'))
    as definer_functions_without_search_path,
  (select count(*) from information_schema.columns
   where table_schema = 'public' and data_type in ('real', 'double precision')) as float_money_columns;

comment on view public.security_audit_summary is
  'Machine-checkable security invariants. Every value must be zero.';


-- =============================================================================
-- 202611280012_notification_functions.sql
-- =============================================================================
-- =============================================================================
-- 202611280012_notification_functions.sql
-- -----------------------------------------------------------------------------
-- Notification routing and delivery processing.
--
-- Two stage design (transactional outbox):
--   Stage 1 (business transaction): enqueue_notification_event() writes an event.
--   Stage 2 (worker / edge function): process_pending_notifications() expands an
--           event into per-recipient notifications, filters by user preferences,
--           enqueues push jobs and records delivery attempts.
--
-- The actual Expo HTTP call is made by the Edge Function / API worker; this
-- layer owns durability, deduplication, routing, quiet hours and retries.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Recipient resolution
-- -----------------------------------------------------------------------------
create or replace function public.notification_recipients(
  p_audience text,
  p_target_profile_id uuid default null
)
returns table (profile_id uuid, role public.app_role, full_name text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.id, p.role, p.full_name
  from public.profiles p
  where p.status = 'active'
    and case p_audience
      when 'owner' then p.role = 'owner'
      when 'admins' then p.role in ('owner', 'admin')
      when 'managers' then p.role in ('owner', 'admin', 'manager')
      when 'all_staff' then true
      when 'user' then p.id = p_target_profile_id
      else false
    end
$$;

-- Owner alerts are private. This predicate keeps owner-targeted categories away
-- from non-owner mailboxes even if a preference row exists.
create or replace function public.is_owner_only_category(p_category public.notification_category)
returns boolean
language sql
immutable
as $$
  select p_category in (
    'sale_completed', 'mpesa_payment', 'cash_payment', 'card_payment', 'bank_transfer',
    'refund', 'sale_cancelled', 'expense', 'daily_summary', 'end_of_day'
  )
$$;

-- -----------------------------------------------------------------------------
-- 2. Preference evaluation (including quiet hours in Africa/Nairobi)
-- -----------------------------------------------------------------------------
create or replace function public.notification_should_deliver(
  p_profile_id uuid,
  p_category public.notification_category,
  p_severity text
)
returns table (in_app boolean, push boolean, sound boolean, vibration boolean)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_pref public.notification_preferences;
  v_local_time time;
  v_in_quiet boolean := false;
  v_severity_rank integer;
  v_min_rank integer;
begin
  select * into v_pref
  from public.notification_preferences
  where profile_id = p_profile_id and category = p_category;

  -- No preference row means "use defaults" (deliver).
  if not found then
    return query select true, true, true, true;
    return;
  end if;

  v_severity_rank := case p_severity
    when 'critical' then 4 when 'warning' then 3 when 'success' then 2 else 1 end;
  v_min_rank := case v_pref.minimum_severity
    when 'critical' then 4 when 'warning' then 3 when 'success' then 2 else 1 end;

  if v_severity_rank < v_min_rank then
    return query select false, false, false, false;
    return;
  end if;

  if v_pref.quiet_hours_enabled then
    v_local_time := (now() at time zone public.business_timezone())::time;

    v_in_quiet := case
      when v_pref.quiet_hours_start <= v_pref.quiet_hours_end
        then v_local_time >= v_pref.quiet_hours_start and v_local_time < v_pref.quiet_hours_end
      else v_local_time >= v_pref.quiet_hours_start or v_local_time < v_pref.quiet_hours_end
    end;
  end if;

  -- Critical alerts pierce quiet hours; everything else is muted to in-app only.
  return query select
    v_pref.in_app_enabled,
    v_pref.push_enabled and not (v_in_quiet and p_severity <> 'critical'),
    v_pref.sound_enabled and not (v_in_quiet and p_severity <> 'critical'),
    v_pref.vibration_enabled and not (v_in_quiet and p_severity <> 'critical');
end
$$;

-- -----------------------------------------------------------------------------
-- 3. Event processing
-- -----------------------------------------------------------------------------
create or replace function public.process_notification_event(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.notification_events;
  v_recipient record;
  v_deliver record;
  v_notification_id uuid;
  v_created integer := 0;
  v_push_jobs integer := 0;
  v_in_app integer := 0;
begin
  select * into v_event
  from public.notification_events
  where id = p_event_id
  for update;

  if not found then
    raise exception 'Notification event not found' using errcode = 'no_data_found';
  end if;

  -- Already handled: retries must never duplicate notifications.
  if v_event.status in ('processed', 'skipped') then
    return jsonb_build_object('event_id', p_event_id, 'status', v_event.status, 'skipped', true);
  end if;

  for v_recipient in
    select * from public.notification_recipients(v_event.audience, v_event.target_profile_id)
  loop
    -- Owner-only categories never reach non-owners.
    if public.is_owner_only_category(v_event.category) and v_recipient.role <> 'owner' then
      continue;
    end if;

    select * into v_deliver
    from public.notification_should_deliver(v_recipient.profile_id, v_event.category, v_event.severity);

    if not coalesce(v_deliver.in_app, true) and not coalesce(v_deliver.push, true) then
      continue;
    end if;

    insert into public.notifications (
      event_id, recipient_id, category, severity, title, body, data,
      reference_type, reference_id
    )
    values (
      v_event.id, v_recipient.profile_id, v_event.category, v_event.severity,
      v_event.title, v_event.body, v_event.data,
      v_event.reference_type, v_event.reference_id
    )
    on conflict (event_id, recipient_id) where event_id is not null do nothing
    returning id into v_notification_id;

    if v_notification_id is null then
      continue;
    end if;

    v_created := v_created + 1;
    v_notification_id := null;

    if coalesce(v_deliver.in_app, true) then
      v_in_app := v_in_app + 1;
    end if;

    if coalesce(v_deliver.push, true) then
      v_push_jobs := v_push_jobs + 1;
    end if;
  end loop;

  update public.notification_events
  set status = 'processed',
      processed_at = now(),
      attempts = attempts + 1,
      last_error = null
  where id = p_event_id;

  return jsonb_build_object(
    'event_id', p_event_id,
    'status', 'processed',
    'notifications_created', v_created,
    'push_jobs', v_push_jobs
  );
end
$$;

-- Worker entry point: claim and process a batch of pending events.
create or replace function public.process_pending_notifications(p_limit integer default 25)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event record;
  v_result jsonb;
  v_processed integer := 0;
  v_failed integer := 0;
begin
  -- Only the service role (server) or an owner may drive the worker.
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     and not public.is_owner() then
    raise exception 'Only the notification worker may process the outbox'
      using errcode = 'insufficient_privilege';
  end if;

  for v_event in
    select id
    from public.notification_events
    where status in ('pending', 'failed')
      and scheduled_for <= now()
      and attempts < max_attempts
    order by scheduled_for
    limit p_limit
    for update skip locked
  loop
    begin
      update public.notification_events set status = 'processing' where id = v_event.id;

      v_result := public.process_notification_event(v_event.id);
      v_processed := v_processed + 1;
    exception
      when others then
        v_failed := v_failed + 1;

        update public.notification_events
        set status = case when attempts + 1 >= max_attempts then 'failed' else 'pending' end,
            attempts = attempts + 1,
            last_error = sqlerrm,
            scheduled_for = now() + make_interval(secs => power(2, attempts)::integer * 15)
        where id = v_event.id;

        insert into public.notification_delivery_logs (
          event_id, channel, status, error_message, payload
        )
        values (v_event.id, 'in_app', 'failed', sqlerrm, jsonb_build_object('stage', 'fanout'));
    end;
  end loop;

  return jsonb_build_object('processed', v_processed, 'failed', v_failed);
end
$$;

-- -----------------------------------------------------------------------------
-- 4. Push delivery bookkeeping (called back by the worker after the HTTP call)
-- -----------------------------------------------------------------------------
create or replace function public.record_push_delivery(
  p_notification_id uuid,
  p_device_token_id uuid,
  p_success boolean,
  p_provider_message_id text default null,
  p_error_code text default null,
  p_error_message text default null
)
returns public.notification_delivery_logs
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_notification public.notifications;
  v_log public.notification_delivery_logs;
  v_failures integer;
begin
  select * into v_notification from public.notifications where id = p_notification_id;
  if not found then
    raise exception 'Notification not found' using errcode = 'no_data_found';
  end if;

  insert into public.notification_delivery_logs (
    notification_id, event_id, device_token_id, profile_id, channel, status,
    provider_message_id, error_code, error_message, sent_at,
    attempt
  )
  values (
    p_notification_id, v_notification.event_id, p_device_token_id,
    v_notification.recipient_id, 'push',
    case when p_success then 'sent'::public.notification_delivery_status
         else 'failed'::public.notification_delivery_status end,
    p_provider_message_id, p_error_code, p_error_message,
    case when p_success then now() end,
    coalesce((select max(attempt) from public.notification_delivery_logs
              where notification_id = p_notification_id and device_token_id = p_device_token_id), 0) + 1
  )
  returning * into v_log;

  if p_device_token_id is not null then
    if p_success then
      update public.device_tokens
      set last_seen_at = now(), failure_count = 0, last_error = null
      where id = p_device_token_id;
    else
      update public.device_tokens
      set failure_count = failure_count + 1,
          last_error = coalesce(p_error_message, p_error_code)
      where id = p_device_token_id
      returning failure_count into v_failures;

      -- Invalid tokens (DeviceNotRegistered) are deactivated, never deleted.
      if p_error_code = 'DeviceNotRegistered' or coalesce(v_failures, 0) >= 5 then
        update public.device_tokens set is_active = false where id = p_device_token_id;
      end if;
    end if;
  end if;

  return v_log;
end
$$;

-- -----------------------------------------------------------------------------
-- 5. Notification preferences API (self-service, owner defaults)
-- -----------------------------------------------------------------------------
create or replace function public.update_notification_preference(
  p_category public.notification_category,
  p_in_app boolean default null,
  p_push boolean default null,
  p_sound boolean default null,
  p_vibration boolean default null,
  p_quiet_hours_enabled boolean default null,
  p_quiet_hours_start time default null,
  p_quiet_hours_end time default null,
  p_minimum_severity text default null
)
returns public.notification_preferences
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_pref public.notification_preferences;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = 'insufficient_privilege';
  end if;

  insert into public.notification_preferences (profile_id, category)
  values (v_uid, p_category)
  on conflict (profile_id, category) do nothing;

  update public.notification_preferences
  set in_app_enabled = coalesce(p_in_app, in_app_enabled),
      push_enabled = coalesce(p_push, push_enabled),
      sound_enabled = coalesce(p_sound, sound_enabled),
      vibration_enabled = coalesce(p_vibration, vibration_enabled),
      quiet_hours_enabled = coalesce(p_quiet_hours_enabled, quiet_hours_enabled),
      quiet_hours_start = coalesce(p_quiet_hours_start, quiet_hours_start),
      quiet_hours_end = coalesce(p_quiet_hours_end, quiet_hours_end),
      minimum_severity = coalesce(p_minimum_severity, minimum_severity)
  where profile_id = v_uid and category = p_category
  returning * into v_pref;

  return v_pref;
end
$$;

create or replace function public.mark_notifications_read(
  p_notification_ids uuid[] default null,
  p_mark_all boolean default false
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = 'insufficient_privilege';
  end if;

  update public.notifications
  set is_read = true, read_at = now()
  where recipient_id = v_uid
    and is_read = false
    and (p_mark_all or id = any (coalesce(p_notification_ids, array[]::uuid[])));

  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- -----------------------------------------------------------------------------
-- 6. Device registration helpers
-- -----------------------------------------------------------------------------
create or replace function public.register_device_token(
  p_token text,
  p_platform public.device_platform default 'android',
  p_device_name text default null,
  p_app_version text default null
)
returns public.device_tokens
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.device_tokens;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = 'insufficient_privilege';
  end if;

  if p_token is null or (p_token not like 'ExponentPushToken[%' and p_token not like 'ExpoPushToken[%') then
    raise exception 'A valid Expo push token is required' using errcode = 'check_violation';
  end if;

  -- A token belongs to exactly one device/user at a time.
  insert into public.device_tokens (profile_id, expo_push_token, platform, device_name, app_version)
  values (v_uid, p_token, p_platform, p_device_name, p_app_version)
  on conflict (expo_push_token) do update
    set profile_id = excluded.profile_id,
        platform = excluded.platform,
        device_name = coalesce(excluded.device_name, public.device_tokens.device_name),
        app_version = coalesce(excluded.app_version, public.device_tokens.app_version),
        is_active = true,
        failure_count = 0,
        last_error = null,
        last_seen_at = now()
  returning * into v_row;

  return v_row;
end
$$;

create or replace function public.deactivate_device_token(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.device_tokens
  set is_active = false
  where expo_push_token = p_token and profile_id = auth.uid();

  return found;
end
$$;

-- -----------------------------------------------------------------------------
-- 7. Daily summary and end-of-day events (scheduled by pg_cron or the worker)
-- -----------------------------------------------------------------------------
create or replace function public.enqueue_daily_summary(p_date date default null)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_date date := coalesce(p_date, public.local_date());
  v_sales numeric(12,2);
  v_count integer;
  v_cash numeric(12,2);
  v_mpesa numeric(12,2);
  v_expenses numeric(12,2);
begin
  select coalesce(sum(total) filter (where status = 'completed'), 0),
         count(*) filter (where status = 'completed')
  into v_sales, v_count
  from public.sales
  where public.local_date(created_at) = v_date;

  select
    coalesce(sum(amount) filter (where method = 'cash'), 0),
    coalesce(sum(amount) filter (where method = 'mpesa'), 0)
  into v_cash, v_mpesa
  from public.payments
  where status = 'successful' and public.local_date(created_at) = v_date;

  select coalesce(sum(amount), 0) into v_expenses
  from public.expenses
  where expense_date = v_date and status in ('approved', 'reimbursed');

  return public.enqueue_notification_event(
    p_category => 'end_of_day',
    p_title => format('Daily summary — %s', to_char(v_date, 'DD Mon YYYY')),
    p_body => format('%s in %s sales. Cash %s, M-Pesa %s, expenses %s. Net %s.',
                   public.format_kes(v_sales), v_count,
                   public.format_kes(v_cash), public.format_kes(v_mpesa),
                   public.format_kes(v_expenses),
                   public.format_kes(v_sales - v_expenses)),
    p_data => jsonb_build_object(
      'date', v_date,
      'sales_total', v_sales,
      'sale_count', v_count,
      'cash_total', v_cash,
      'mpesa_total', v_mpesa,
      'expenses_total', v_expenses,
      'deep_link', 'sensei://reports/daily'
    ),
    p_audience => 'owner',
    p_reference_type => 'daily_summary',
    p_reference_id => null,
    p_severity => 'info',
    p_amount => v_sales,
    p_dedupe_key => format('daily-summary:%s', v_date)
  );
end
$$;

-- Expired held sales cleanup is idempotent and safe to call on a schedule.
create or replace function public.run_maintenance_jobs()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_expired integer;
  v_events jsonb;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     and not public.is_owner() then
    raise exception 'Only the server may run maintenance jobs'
      using errcode = 'insufficient_privilege';
  end if;

  v_expired := public.expire_stale_sales();
  v_events := public.process_pending_notifications(50);

  return jsonb_build_object(
    'expired_sales', v_expired,
    'notifications', v_events,
    'ran_at', now()
  );
end
$$;

-- -----------------------------------------------------------------------------
-- 8. Scheduled jobs (pg_cron when available on the Supabase instance)
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.schedule('sensei-expire-sales', '*/5 * * * *',
        $cron$select public.expire_stale_sales();$cron$);
    exception when others then null;
    end;

    begin
      perform cron.schedule('sensei-daily-summary', '0 18 * * *',
        $cron$select public.enqueue_daily_summary();$cron$);
    exception when others then null;
    end;
  end if;
end
$$;


-- =============================================================================
-- 202611280013_reporting_views.sql
-- =============================================================================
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


-- =============================================================================
-- 202611280014_payment_reference_relaxation.sql
-- =============================================================================
-- =============================================================================
-- 202611280014_payment_reference_relaxation.sql
-- -----------------------------------------------------------------------------
-- A payment can fail before it ever receives a provider reference:
--
--   * Daraja rejects the STK request itself (wrong shortcode, no credentials on a
--     demo deployment), so no CheckoutRequestID is ever issued;
--   * the customer's prompt expires and the daily maintenance sweep cancels the
--     payment without a provider reference.
--
-- The original `payments_method_reference` constraint only exempted `pending`, so
-- both paths raised a check violation. That was worse than a missing audit trail:
-- `expire_stale_sales()` aborted mid-loop, so the sale stayed open and its reserved
-- stock was never released.
--
-- The invariant that actually matters is the other direction: money that *moved*
-- (successful, refunded, reversed) must be traceable to a reference. Payments that
-- received nothing need no reference to prove it, and `failure_reason` records why.
-- =============================================================================

alter table public.payments drop constraint if exists payments_method_reference;

alter table public.payments
  add constraint payments_method_reference check (
    -- Cash and store credit have no external reference by design.
    method in ('cash', 'customer_credit')
    -- Nothing was received: a reference is not required to prove that.
    or status in ('pending', 'failed', 'cancelled')
    -- Money moved: it must be traceable to the provider or to a till reference.
    or reference is not null
    or provider_reference is not null
    or failure_reason is not null
  );

comment on constraint payments_method_reference on public.payments is
  'A successful/refunded/reversed payment must carry a reference (or be cash/credit). '
  'Pending, failed and cancelled payments may be closed without one — they received '
  'no money — so an STK request that never reached Daraja can still be settled.';


-- =============================================================================
-- 202611280015_profile_backfill.sql
-- =============================================================================
-- =============================================================================
-- 202611280015_profile_backfill.sql
-- -----------------------------------------------------------------------------
-- A person can end up signed in with no profile row, and nothing repaired it:
--
--   * they registered before the migrations were applied, so
--     `on_auth_user_created` did not exist yet and never fired for them;
--   * the trigger was dropped or replaced during a partial re-apply;
--   * the row was deleted.
--
-- The app used to show "This account is deactivated" for that, and
-- `bootstrap_owner()` then refused with 'Profile not found' — so the one function
-- meant to rescue a fresh install could not rescue this case. The result was an
-- account that could sign in and do nothing, with no documented way out.
--
-- This migration (1) creates the missing rows from `auth.users`, and (2) teaches
-- `bootstrap_owner` to create the profile instead of refusing.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Backfill: every auth user gets a profile, exactly as the trigger would.
-- -----------------------------------------------------------------------------
insert into public.profiles (id, full_name, email, phone, role, status)
select
  u.id,
  left(
    coalesce(
      nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(u.raw_user_meta_data ->> 'name'), ''),
      split_part(coalesce(u.email, 'staff'), '@', 1)
    ),
    120
  ),
  u.email,
  nullif(trim(coalesce(u.raw_user_meta_data ->> 'phone', u.phone)), ''),
  -- Backfilling never grants privilege. Promotion stays an owner action.
  'employee',
  'active'
from auth.users u
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- 2. `bootstrap_owner` creates the profile when it is missing.
-- -----------------------------------------------------------------------------
create or replace function public.bootstrap_owner(
  p_profile_id uuid,
  p_full_name text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
  v_owner_exists boolean;
  v_user_exists boolean;
begin
  -- Serialise concurrent first-run attempts.
  perform pg_advisory_xact_lock(918273645);

  select exists (
    select 1 from public.profiles where role = 'owner' and status = 'active'
  ) into v_owner_exists;

  if v_owner_exists then
    raise exception 'The business already has an owner account'
      using errcode = 'insufficient_privilege';
  end if;

  -- The usual reason a profile is missing is that the person registered before the
  -- migrations were applied. The auth user exists, so the profile can be rebuilt.
  if not exists (select 1 from public.profiles where id = p_profile_id) then
    select exists (select 1 from auth.users where id = p_profile_id) into v_user_exists;

    if not v_user_exists then
      raise exception 'No auth user or profile exists with id %', p_profile_id
        using errcode = 'no_data_found';
    end if;

    insert into public.profiles (id, full_name, email, phone, role, status)
    select
      u.id,
      left(
        coalesce(
          nullif(trim(p_full_name), ''),
          nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
          split_part(coalesce(u.email, 'staff'), '@', 1)
        ),
        120
      ),
      u.email,
      nullif(trim(coalesce(u.raw_user_meta_data ->> 'phone', u.phone)), ''),
      'employee',
      'active'
    from auth.users u
    where u.id = p_profile_id
    on conflict (id) do nothing;

    perform public.write_audit_log(
      'profile.repaired', 'profile', p_profile_id::text,
      'Missing profile recreated from the auth user during owner bootstrap',
      null, null, jsonb_build_object('reason', 'missing_profile')
    );
  end if;

  perform set_config('sensei.privileged_operation', 'on', true);

  update public.profiles
  set role = 'owner',
      full_name = coalesce(nullif(trim(p_full_name), ''), full_name),
      updated_at = now()
  where id = p_profile_id
  returning * into v_profile;

  perform set_config('sensei.privileged_operation', 'off', true);

  perform public.write_audit_log(
    'profile.owner_bootstrapped', 'profile', p_profile_id::text,
    'Initial owner account provisioned',
    jsonb_build_object('role', 'employee'),
    jsonb_build_object('role', 'owner')
  );

  return v_profile;
end
$$;

comment on function public.bootstrap_owner(uuid, text) is
  'Promotes the first owner. Creates the profile from the auth user when it is missing, '
  'which is the state left behind by a deployment whose migrations were applied after '
  'someone registered. Refuses once an active owner exists.';


-- =============================================================================
-- supabase/seed.sql — reference data and business settings
-- =============================================================================
-- =============================================================================
-- supabase/seed.sql
-- -----------------------------------------------------------------------------
-- Idempotent reference bootstrap, safe to run on every `supabase db reset`.
--
-- It intentionally does NOT create demo sales, fake payments or fake customers:
-- the production database must only ever contain real business records.
-- Demo data for local development lives in scripts/seed-demo.mjs.
--
-- Reference data (units, categories, service catalogue, chart of accounts,
-- expense categories, shifts) is inserted by the migrations themselves so that
-- a fresh deploy is immediately usable.
-- =============================================================================

-- Business identity (single row). Edit through Administration > Business
-- Settings after go-live; these defaults are placeholders only for contact data.
update public.business_settings
set business_name = coalesce(nullif(business_name, ''), 'Sensei Digital Cyber Cafe'),
    currency = 'KES',
    currency_symbol = 'KSh',
    timezone = 'Africa/Nairobi',
    tax_enabled = false,
    tax_rate = 0
where id;

-- Operational switches that should exist by default.
insert into public.system_settings (key, value, description, category)
values
  ('pos.require_customer_for_credit', 'true'::jsonb, 'Credit sales require a registered customer', 'pos'),
  ('pos.auto_print_receipt', 'false'::jsonb, 'Automatically open the receipt after checkout', 'pos'),
  ('pos.sound_on_add_item', 'true'::jsonb, 'Play a confirmation sound when an item is scanned', 'pos'),
  ('inventory.allow_fractional_quantities', 'true'::jsonb, 'Permit decimal stock quantities', 'inventory'),
  ('mpesa.stk_timeout_seconds', '90'::jsonb, 'Seconds before an STK request is treated as timed out', 'mpesa'),
  ('mpesa.auto_reconcile', 'true'::jsonb, 'Query Safaricom for attempts without a callback', 'mpesa'),
  ('notifications.daily_summary_time', '"18:00"'::jsonb, 'Local time for the daily owner summary', 'notifications'),
  ('security.session_timeout_minutes', '720'::jsonb, 'Idle session timeout for web sessions', 'security'),
  ('security.max_failed_logins', '8'::jsonb, 'Failed login attempts before a temporary lockout', 'security')
on conflict (key) do nothing;

-- Storage buckets are created by migration 11; nothing to do here.

-- Sanity checks that fail loudly if the reference data is missing.
do $$
declare
  v_services integer;
  v_accounts integer;
  v_shifts integer;
begin
  select count(*) into v_services from public.services;
  if v_services < 10 then
    raise exception 'Seed check failed: service catalogue has % rows (expected >= 10)', v_services;
  end if;

  select count(*) into v_accounts from public.accounts;
  if v_accounts < 20 then
    raise exception 'Seed check failed: chart of accounts has % rows (expected >= 20)', v_accounts;
  end if;

  select count(*) into v_shifts from public.shifts;
  if v_shifts < 1 then
    raise exception 'Seed check failed: no shifts configured';
  end if;
end
$$;
