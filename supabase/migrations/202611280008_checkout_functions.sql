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
