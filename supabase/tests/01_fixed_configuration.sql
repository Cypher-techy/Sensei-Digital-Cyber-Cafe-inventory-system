-- ---------------------------------------------------------------------------
-- Fixed configuration and structural contracts.
--
-- These are the settings the business spec froze: Kenya, KES, Africa/Nairobi, tax
-- disabled, one business, money in NUMERIC(12,2), UUID primary keys, UTC storage.
-- If any of these drift, the shop's receipts and reports become wrong, so they are
-- asserted rather than trusted.
-- ---------------------------------------------------------------------------

begin;

do $$
declare
  settings public.business_settings;
  bad integer;
begin
  select * into settings from public.business_settings limit 1;
  if settings.id is null then
    raise exception 'business_settings row is missing';
  end if;

  if settings.currency <> 'KES' then
    raise exception 'currency must be KES, found %', settings.currency;
  end if;

  if settings.timezone <> 'Africa/Nairobi' then
    raise exception 'timezone must be Africa/Nairobi, found %', settings.timezone;
  end if;

  -- Tax handling is fixed: the business is not VAT registered, so every tax amount
  -- on a sale must stay zero rather than being silently computed.
  if settings.tax_enabled then
    raise exception 'tax_enabled must be false for this business';
  end if;

  if public.business_timezone() <> 'Africa/Nairobi' then
    raise exception 'business_timezone() returned %', public.business_timezone();
  end if;

  -- Local date must follow Nairobi, not UTC, or the daily close lands on the
  -- wrong day between 21:00 and midnight UTC.
  if public.local_date(now()) <> (now() at time zone 'Africa/Nairobi')::date then
    raise exception 'local_date(now()) does not match Africa/Nairobi';
  end if;

  -- No VAT / tax columns may hold a non-zero value on existing sales.
  select count(*) into bad from public.sales where coalesce(tax_total, 0) <> 0;
  if bad > 0 then
    raise exception '% sale(s) carry a non-zero tax_total', bad;
  end if;

  -- Single business: exactly one settings row.
  select count(*) into bad from public.business_settings;
  if bad <> 1 then
    raise exception 'expected exactly one business_settings row, found %', bad;
  end if;
end $$;

-- Money columns: NUMERIC only, never float.
do $$
declare
  offenders text;
begin
  select string_agg(table_name || '.' || column_name, ', ') into offenders
  from information_schema.columns
  where table_schema = 'public'
    and data_type in ('double precision', 'real');

  if offenders is not null then
    raise exception 'floating point money columns found: %', offenders;
  end if;
end $$;

-- Primary keys: business records use UUIDs. Four tables are documented exceptions
-- (append-only logs keyed by bigserial for volume, singletons, and a composite
-- natural key for the receipt/sale number counters).
do $$
declare
  offenders text;
  allowed text[] := array['audit_logs', 'ledger_entries', 'notification_delivery_logs',
                          'business_settings', 'system_settings', 'document_counters'];
begin
  select string_agg(distinct c.relname, ', ') into offenders
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  join pg_index i on i.indrelid = c.oid and i.indisprimary
  where n.nspname = 'public'
    and c.relkind = 'r'
    and a.attnum = any (i.indkey)
    and format_type(a.atttypid, a.atttypmod) <> 'uuid'
    and c.relname <> all (allowed);

  if offenders is not null then
    raise exception 'non-UUID primary keys found outside the documented exceptions: %', offenders;
  end if;

  -- Sanity: the UUID tables must actually have UUID keys.
  select string_agg(c.relname, ', ') into offenders
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  where n.nspname = 'public' and c.relkind = 'r' and a.attname = 'id'
    and format_type(a.atttypid, a.atttypmod) <> 'uuid'
    and c.relname <> all (allowed);

  if offenders is not null then
    raise exception 'id column is not UUID on: %', offenders;
  end if;
end $$;

-- Timestamps are stored with time zone (UTC storage, local display).
do $$
declare
  offenders text;
begin
  select string_agg(table_name || '.' || column_name, ', ') into offenders
  from information_schema.columns
  where table_schema = 'public'
    and data_type = 'timestamp without time zone'
    and column_name in ('created_at', 'updated_at', 'completed_at', 'confirmed_at', 'recorded_at');

  if offenders is not null then
    raise exception 'naive timestamps found: %', offenders;
  end if;
end $$;

-- Reference data the till depends on.
do $$
declare
  n integer;
begin
  select count(*) into n from public.services where is_active;
  if n < 5 then
    raise exception 'expected at least 5 active cyber services, found %', n;
  end if;

  select count(*) into n from public.accounts where is_active;
  if n < 10 then
    raise exception 'chart of accounts looks incomplete (% rows)', n;
  end if;

  select count(*) into n from public.customers where is_walk_in;
  if n <> 1 then
    raise exception 'expected exactly one walk-in customer, found %', n;
  end if;

  select count(*) into n from public.units;
  if n < 3 then
    raise exception 'units of measure missing (% rows)', n;
  end if;
end $$;

rollback;
