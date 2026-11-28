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
