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
