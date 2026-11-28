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
