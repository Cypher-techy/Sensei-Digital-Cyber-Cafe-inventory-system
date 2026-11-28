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
