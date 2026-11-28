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
