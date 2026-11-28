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
