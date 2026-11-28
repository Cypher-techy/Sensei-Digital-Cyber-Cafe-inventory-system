-- =============================================================================
-- 202611280002_inventory_and_suppliers.sql
-- -----------------------------------------------------------------------------
-- Inventory catalogue, stock ledger, stocktaking and the purchasing chain.
--
-- Design rules enforced here:
--   * products.stock_quantity is a DERIVED cache. The stock_movements table is
--     the ledger of record and every quantity change must pass through the
--     SECURITY DEFINER functions in 202611280007_inventory_functions.sql.
--   * A purchase order NEVER increases stock. Only goods receipts do.
--   * Money is NUMERIC(12,2); quantities are NUMERIC(14,3).
--   * Movement rows are append-only and idempotent via idempotency_key.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enumerated types
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'stock_movement_type' and n.nspname = 'public') then
    create type public.stock_movement_type as enum (
      'opening_stock',      -- initial stock when the business adopts the system
      'purchase_receipt',   -- goods received from a supplier
      'sale',               -- sold through the POS
      'sale_reversal',      -- sale cancelled/refunded, stock returned
      'adjustment_in',      -- manual positive adjustment (counted surplus)
      'adjustment_out',     -- manual negative adjustment (counted shortage)
      'damage',             -- damaged / unsellable
      'customer_return',    -- customer returned goods to stock
      'purchase_return',    -- goods returned to supplier
      'transfer_in',
      'transfer_out'
    );
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'purchase_order_status' and n.nspname = 'public') then
    create type public.purchase_order_status as enum (
      'draft', 'submitted', 'partially_received', 'received', 'cancelled', 'closed'
    );
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'stock_count_status' and n.nspname = 'public') then
    create type public.stock_count_status as enum ('draft', 'in_progress', 'completed', 'cancelled');
  end if;

  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'goods_receipt_status' and n.nspname = 'public') then
    create type public.goods_receipt_status as enum ('draft', 'posted', 'cancelled');
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Categories and units
-- -----------------------------------------------------------------------------
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null,
  description text,
  parent_id uuid references public.categories (id) on delete set null,
  applies_to text not null default 'both' check (applies_to in ('product', 'service', 'both')),
  colour text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_categories_slug on public.categories (lower(slug));
create index if not exists idx_categories_active on public.categories (is_active, sort_order);

drop trigger if exists trg_categories_updated_at on public.categories;
create trigger trg_categories_updated_at
  before update on public.categories
  for each row execute function public.set_updated_at();

create table if not exists public.units (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  allows_fraction boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_units_code on public.units (lower(code));

-- -----------------------------------------------------------------------------
-- 3. Products
-- -----------------------------------------------------------------------------
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  sku text not null,
  name text not null,
  description text,
  category_id uuid references public.categories (id) on delete set null,
  unit_id uuid references public.units (id) on delete set null,
  image_url text,
  cost_price numeric(12,2) not null default 0 check (cost_price >= 0),
  retail_price numeric(12,2) not null default 0 check (retail_price >= 0),
  wholesale_price numeric(12,2) check (wholesale_price is null or wholesale_price >= 0),
  stock_quantity numeric(14,3) not null default 0,
  reserved_quantity numeric(14,3) not null default 0 check (reserved_quantity >= 0),
  reorder_level numeric(14,3) not null default 5 check (reorder_level >= 0),
  track_stock boolean not null default true,
  is_active boolean not null default true,
  is_sellable boolean not null default true,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_sku_not_blank check (char_length(trim(sku)) > 0),
  constraint products_name_not_blank check (char_length(trim(name)) > 0),
  constraint products_prices_sane check (retail_price >= 0 and cost_price >= 0)
);

create unique index if not exists uq_products_sku on public.products (lower(sku));
create index if not exists idx_products_category on public.products (category_id);
create index if not exists idx_products_active on public.products (is_active);
create index if not exists idx_products_name on public.products (lower(name));
create index if not exists idx_products_low_stock on public.products (stock_quantity, reorder_level)
  where track_stock and is_active;

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

comment on table public.products is
  'Sellable catalogue items. stock_quantity/reserved_quantity are caches maintained '
  'exclusively by the inventory ledger functions; direct writes are blocked by trigger.';

-- Derived status helper used by POS, reports and dashboards.
create or replace function public.product_stock_status(
  p_stock numeric,
  p_reorder numeric,
  p_track boolean
)
returns text
language sql
immutable
as $$
  select case
    when not coalesce(p_track, true) then 'untracked'
    when coalesce(p_stock, 0) <= 0 then 'out_of_stock'
    when coalesce(p_stock, 0) <= coalesce(p_reorder, 0) then 'low_stock'
    else 'in_stock'
  end
$$;

-- -----------------------------------------------------------------------------
-- 4. Barcodes (multiple per product)
-- -----------------------------------------------------------------------------
create table if not exists public.product_barcodes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  barcode text not null,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  constraint product_barcodes_not_blank check (char_length(trim(barcode)) > 0)
);

create unique index if not exists uq_product_barcodes_value on public.product_barcodes (barcode);
create index if not exists idx_product_barcodes_product on public.product_barcodes (product_id);
create unique index if not exists uq_product_barcodes_primary
  on public.product_barcodes (product_id) where is_primary;

-- -----------------------------------------------------------------------------
-- 5. Stock movement ledger
-- -----------------------------------------------------------------------------
create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete restrict,
  movement_type public.stock_movement_type not null,
  quantity_delta numeric(14,3) not null check (quantity_delta <> 0),
  quantity_before numeric(14,3) not null,
  quantity_after numeric(14,3) not null,
  unit_cost numeric(12,2),
  total_cost numeric(12,2) generated always as (
    case when unit_cost is null then null
         else public.round_money(abs(quantity_delta) * unit_cost) end
  ) stored,
  reference_type text,
  reference_id uuid,
  reason text,
  notes text,
  performed_by uuid,
  idempotency_key text,
  created_at timestamptz not null default now(),
  constraint stock_movements_math check (
    public.round_money(quantity_before + quantity_delta) = public.round_money(quantity_after)
  )
);

create unique index if not exists uq_stock_movements_idempotency
  on public.stock_movements (idempotency_key) where idempotency_key is not null;
create index if not exists idx_stock_movements_product on public.stock_movements (product_id, created_at desc);
create index if not exists idx_stock_movements_created on public.stock_movements (created_at desc);
create index if not exists idx_stock_movements_reference on public.stock_movements (reference_type, reference_id);

drop trigger if exists trg_stock_movements_append_only on public.stock_movements;
create trigger trg_stock_movements_append_only
  before update or delete on public.stock_movements
  for each row execute function public.prevent_mutation();

comment on table public.stock_movements is
  'Append-only stock ledger. Every quantity change to products must create one row.';

-- -----------------------------------------------------------------------------
-- 6. Stocktaking
-- -----------------------------------------------------------------------------
create table if not exists public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  count_number text not null,
  status public.stock_count_status not null default 'draft',
  notes text,
  started_by uuid,
  completed_by uuid,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  total_variance_value numeric(12,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_stock_counts_number on public.stock_counts (count_number);
create index if not exists idx_stock_counts_status on public.stock_counts (status);

drop trigger if exists trg_stock_counts_updated_at on public.stock_counts;
create trigger trg_stock_counts_updated_at
  before update on public.stock_counts
  for each row execute function public.set_updated_at();

create table if not exists public.stock_count_items (
  id uuid primary key default gen_random_uuid(),
  stock_count_id uuid not null references public.stock_counts (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete restrict,
  system_quantity numeric(14,3) not null,
  counted_quantity numeric(14,3),
  variance numeric(14,3) generated always as (coalesce(counted_quantity, system_quantity) - system_quantity) stored,
  unit_cost numeric(12,2),
  variance_value numeric(12,2),
  adjustment_movement_id uuid references public.stock_movements (id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  unique (stock_count_id, product_id)
);

create index if not exists idx_stock_count_items_count on public.stock_count_items (stock_count_id);

-- -----------------------------------------------------------------------------
-- 7. Suppliers
-- -----------------------------------------------------------------------------
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  supplier_code text not null,
  name text not null,
  contact_name text,
  phone text,
  email text,
  address text,
  city text,
  kra_pin text,
  payment_terms_days integer not null default 0 check (payment_terms_days >= 0),
  credit_limit numeric(12,2) not null default 0 check (credit_limit >= 0),
  opening_balance numeric(12,2) not null default 0,
  balance numeric(12,2) not null default 0,
  is_active boolean not null default true,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint suppliers_name_not_blank check (char_length(trim(name)) > 0)
);

create unique index if not exists uq_suppliers_code on public.suppliers (lower(supplier_code));
create index if not exists idx_suppliers_active on public.suppliers (is_active);
create index if not exists idx_suppliers_name on public.suppliers (lower(name));

drop trigger if exists trg_suppliers_updated_at on public.suppliers;
create trigger trg_suppliers_updated_at
  before update on public.suppliers
  for each row execute function public.set_updated_at();

comment on column public.suppliers.balance is
  'Amount owed to the supplier. Maintained by purchasing/payment functions only.';

-- -----------------------------------------------------------------------------
-- 8. Purchase orders
-- -----------------------------------------------------------------------------
create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_number text not null,
  supplier_id uuid not null references public.suppliers (id) on delete restrict,
  status public.purchase_order_status not null default 'draft',
  order_date date not null default public.local_date(),
  expected_date date,
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  discount_total numeric(12,2) not null default 0 check (discount_total >= 0),
  total numeric(12,2) not null default 0 check (total >= 0),
  amount_paid numeric(12,2) not null default 0 check (amount_paid >= 0),
  balance numeric(12,2) not null default 0,
  notes text,
  created_by uuid,
  approved_by uuid,
  approved_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_purchase_orders_number on public.purchase_orders (po_number);
create index if not exists idx_purchase_orders_supplier on public.purchase_orders (supplier_id, created_at desc);
create index if not exists idx_purchase_orders_status on public.purchase_orders (status);

drop trigger if exists trg_purchase_orders_updated_at on public.purchase_orders;
create trigger trg_purchase_orders_updated_at
  before update on public.purchase_orders
  for each row execute function public.set_updated_at();

create table if not exists public.purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references public.purchase_orders (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete restrict,
  description text,
  quantity_ordered numeric(14,3) not null check (quantity_ordered > 0),
  quantity_received numeric(14,3) not null default 0 check (quantity_received >= 0),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  discount_amount numeric(12,2) not null default 0 check (discount_amount >= 0),
  line_total numeric(12,2) generated always as (
    public.round_money(quantity_ordered * unit_cost - discount_amount)
  ) stored,
  created_at timestamptz not null default now(),
  constraint purchase_order_items_received_le_ordered check (quantity_received <= quantity_ordered)
);

create index if not exists idx_purchase_order_items_po on public.purchase_order_items (purchase_order_id);
create index if not exists idx_purchase_order_items_product on public.purchase_order_items (product_id);

-- -----------------------------------------------------------------------------
-- 9. Goods received notes
-- -----------------------------------------------------------------------------
create table if not exists public.goods_receipts (
  id uuid primary key default gen_random_uuid(),
  grn_number text not null,
  purchase_order_id uuid references public.purchase_orders (id) on delete restrict,
  supplier_id uuid not null references public.suppliers (id) on delete restrict,
  status public.goods_receipt_status not null default 'draft',
  received_date date not null default public.local_date(),
  invoice_number text,
  invoice_date date,
  total_cost numeric(12,2) not null default 0 check (total_cost >= 0),
  notes text,
  received_by uuid,
  posted_by uuid,
  posted_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_goods_receipts_number on public.goods_receipts (grn_number);
create index if not exists idx_goods_receipts_po on public.goods_receipts (purchase_order_id);
create index if not exists idx_goods_receipts_supplier on public.goods_receipts (supplier_id, received_date desc);

drop trigger if exists trg_goods_receipts_updated_at on public.goods_receipts;
create trigger trg_goods_receipts_updated_at
  before update on public.goods_receipts
  for each row execute function public.set_updated_at();

create table if not exists public.goods_receipt_items (
  id uuid primary key default gen_random_uuid(),
  goods_receipt_id uuid not null references public.goods_receipts (id) on delete cascade,
  purchase_order_item_id uuid references public.purchase_order_items (id) on delete set null,
  product_id uuid not null references public.products (id) on delete restrict,
  quantity_received numeric(14,3) not null check (quantity_received > 0),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  line_total numeric(12,2) generated always as (public.round_money(quantity_received * unit_cost)) stored,
  stock_movement_id uuid references public.stock_movements (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_goods_receipt_items_grn on public.goods_receipt_items (goods_receipt_id);
create index if not exists idx_goods_receipt_items_product on public.goods_receipt_items (product_id);

-- -----------------------------------------------------------------------------
-- 10. Supplier payments (declared here so inventory reporting can reference it;
--     ledger posting lives in 202611280010_accounting_functions.sql)
-- -----------------------------------------------------------------------------
create table if not exists public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  payment_number text not null,
  supplier_id uuid not null references public.suppliers (id) on delete restrict,
  purchase_order_id uuid references public.purchase_orders (id) on delete set null,
  amount numeric(12,2) not null check (amount > 0),
  payment_method text not null check (payment_method in ('cash', 'mpesa', 'card', 'bank_transfer', 'cheque')),
  reference text,
  paid_at timestamptz not null default now(),
  recorded_by uuid,
  notes text,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_supplier_payments_number on public.supplier_payments (payment_number);
create index if not exists idx_supplier_payments_supplier on public.supplier_payments (supplier_id, paid_at desc);

-- -----------------------------------------------------------------------------
-- 11. RLS enablement and baseline read policies
-- -----------------------------------------------------------------------------
alter table public.categories enable row level security;
alter table public.units enable row level security;
alter table public.products enable row level security;
alter table public.product_barcodes enable row level security;
alter table public.stock_movements enable row level security;
alter table public.stock_counts enable row level security;
alter table public.stock_count_items enable row level security;
alter table public.suppliers enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;
alter table public.goods_receipts enable row level security;
alter table public.goods_receipt_items enable row level security;
alter table public.supplier_payments enable row level security;

drop policy if exists categories_read on public.categories;
create policy categories_read on public.categories
  for select to authenticated using (public.is_staff());

drop policy if exists units_read on public.units;
create policy units_read on public.units
  for select to authenticated using (public.is_staff());

drop policy if exists products_read on public.products;
create policy products_read on public.products
  for select to authenticated using (public.is_staff());

drop policy if exists product_barcodes_read on public.product_barcodes;
create policy product_barcodes_read on public.product_barcodes
  for select to authenticated using (public.is_staff());

drop policy if exists stock_movements_read on public.stock_movements;
create policy stock_movements_read on public.stock_movements
  for select to authenticated using (public.is_staff());

drop policy if exists stock_counts_read on public.stock_counts;
create policy stock_counts_read on public.stock_counts
  for select to authenticated using (public.is_staff());

drop policy if exists stock_count_items_read on public.stock_count_items;
create policy stock_count_items_read on public.stock_count_items
  for select to authenticated using (public.is_staff());

drop policy if exists suppliers_read on public.suppliers;
create policy suppliers_read on public.suppliers
  for select to authenticated using (public.is_staff());

drop policy if exists purchase_orders_read on public.purchase_orders;
create policy purchase_orders_read on public.purchase_orders
  for select to authenticated using (public.is_staff());

drop policy if exists purchase_order_items_read on public.purchase_order_items;
create policy purchase_order_items_read on public.purchase_order_items
  for select to authenticated using (public.is_staff());

drop policy if exists goods_receipts_read on public.goods_receipts;
create policy goods_receipts_read on public.goods_receipts
  for select to authenticated using (public.is_staff());

drop policy if exists goods_receipt_items_read on public.goods_receipt_items;
create policy goods_receipt_items_read on public.goods_receipt_items
  for select to authenticated using (public.is_staff());

drop policy if exists supplier_payments_read on public.supplier_payments;
create policy supplier_payments_read on public.supplier_payments
  for select to authenticated using (public.can_view_financials());

-- -----------------------------------------------------------------------------
-- 12. Reference data
-- -----------------------------------------------------------------------------
insert into public.units (code, name, allows_fraction) values
  ('pcs', 'Pieces', false),
  ('ream', 'Ream (500 sheets)', false),
  ('rim', 'Rim', false),
  ('box', 'Box', false),
  ('pack', 'Pack', false),
  ('dozen', 'Dozen', false),
  ('kg', 'Kilogram', true),
  ('litre', 'Litre', true),
  ('page', 'Page', false),
  ('hour', 'Hour', true),
  ('minute', 'Minute', true),
  ('job', 'Job', false)
on conflict do nothing;

insert into public.categories (name, slug, applies_to, sort_order) values
  ('Stationery', 'stationery', 'product', 10),
  ('Printing & Photocopy', 'printing', 'both', 20),
  ('Computer Accessories', 'computer-accessories', 'product', 30),
  ('Airtime & Scratch Cards', 'airtime', 'product', 40),
  ('Lamination & Binding', 'lamination-binding', 'both', 50),
  ('Photography', 'photography', 'service', 60),
  ('Internet & Online Services', 'internet-services', 'service', 70),
  ('Refreshments', 'refreshments', 'product', 80),
  ('Other', 'other', 'both', 999)
on conflict do nothing;
