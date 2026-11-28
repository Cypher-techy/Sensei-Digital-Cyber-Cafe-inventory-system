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
