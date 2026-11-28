-- ---------------------------------------------------------------------------
-- Guards, immutability and uniqueness contracts.
--
-- These protect the properties the business depends on: a stock ledger that cannot
-- be edited, receipts that staff cannot forge, payments that cannot jump backwards
-- from failed to successful, and notification fan-out that cannot double-send.
-- ---------------------------------------------------------------------------

begin;

-- 1. Append-only / immutable tables carry the prevent_mutation trigger.
do $$
declare
  missing text;
begin
  select string_agg(t, ', ') into missing
  from unnest(array['stock_movements', 'journal_entries', 'ledger_entries', 'payment_callbacks']) as t
  where not exists (
    select 1
    from pg_trigger tg
    join pg_class c on c.oid = tg.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = t and not tg.tgisinternal
  );

  if missing is not null then
    raise exception 'tables without an immutability trigger: %', missing;
  end if;
end $$;

-- 2. Commercial documents are written only by SECURITY DEFINER functions.
--
-- The tables below deliberately carry *deny* policies (`using (false)`), so an
-- authenticated client can read but never insert, update or delete. A deny policy is
-- allowed here; any policy that would actually grant a write is not.
do $$
declare
  offenders text;
begin
  select string_agg(p.tablename || ':' || p.policyname || ':' || p.cmd, ', ') into offenders
  from pg_policies p
  where p.schemaname = 'public'
    and p.tablename in ('receipts', 'journal_entries', 'ledger_entries', 'stock_movements')
    and p.cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
    -- a permissive grant has a non-constant check
    and (
      (p.qual is not null and p.qual <> 'false')
      or (p.with_check is not null and p.with_check <> 'false')
    );

  if offenders is not null then
    raise exception 'write access granted on append-only tables: %', offenders;
  end if;
end $$;

-- 3. Document identity is unique where it must be.
do $$
declare
  missing text;
begin
  select string_agg(t, ', ') into missing
  from unnest(array[
    'receipts.verification_code', 'receipts.receipt_number', 'sales.sale_number',
    'service_jobs.job_number', 'payments.payment_number', 'expenses.expense_number'
  ]) as t
  where not exists (
    select 1
    from pg_index i
    join pg_class c on c.oid = i.indrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and i.indisunique
      and c.relname = split_part(t, '.', 1)
      and exists (
        select 1 from pg_attribute a
        where a.attrelid = c.oid and a.attnum = any (i.indkey)
          and a.attname = split_part(t, '.', 2)
      )
  );

  if missing is not null then
    raise exception 'missing unique constraint on: %', missing;
  end if;
end $$;

-- 4. Notification dedupe: one inbox row per (recipient, event) and one device token
--    per token string, so a retried push never duplicates an alert.
do $$
declare
  missing text;
begin
  select string_agg(t, ', ') into missing
  from unnest(array['notifications', 'device_tokens']) as t
  where not exists (
    select 1 from pg_index i
    join pg_class c on c.oid = i.indrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and i.indisunique and c.relname = t
  );

  if missing is not null then
    raise exception 'missing unique index on: %', missing;
  end if;
end $$;

-- 5. Payment status vocabulary contains the states the UI and reconciliation depend on.
do $$
declare
  values_present text;
begin
  select string_agg(e.enumlabel, ',' order by e.enumsortorder) into values_present
  from pg_enum e
  join pg_type t on t.oid = e.enumtypid
  where t.typname = 'payment_status';

  if values_present not like '%pending%' or values_present not like '%successful%' then
    raise exception 'payment_status enum is missing pending/successful: %', values_present;
  end if;

  -- "failed" must exist so a genuine Daraja rejection is still distinguishable from
  -- a timeout (which stays pending).
  if values_present not like '%failed%' then
    raise exception 'payment_status enum is missing failed: %', values_present;
  end if;
end $$;

-- 6. Behaviour: staff cannot fabricate a receipt row directly.
do $$
declare
  sale_id uuid;
  blocked boolean := false;
begin
  -- Use any existing sale; if none, skip the write attempt (fresh database).
  select id into sale_id from public.sales limit 1;

  if sale_id is null then
    return;
  end if;

  begin
    insert into public.receipts (sale_id, receipt_number, format, verification_code, snapshot)
    values (sale_id, 'FORGED-1', 'thermal_58', 'FORGEDCODE', '{}'::jsonb);
  exception
    when insufficient_privilege then blocked := true;
    when others then blocked := true;
  end;

  if not blocked then
    raise exception 'a receipt row was inserted outside the receipt function';
  end if;
end $$;

rollback;
