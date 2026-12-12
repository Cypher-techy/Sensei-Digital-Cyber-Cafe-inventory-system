-- =============================================================================
-- 202611280011_rls_completion.sql
-- -----------------------------------------------------------------------------
-- Complete row level security.
--
-- Principles applied to every table:
--   * RLS is enabled (migration 1-6) and there is no permissive fallback.
--   * Reads are scoped by role; writes are far more restrictive than reads.
--   * Financial documents (sales, payments, ledger, refunds, receipts) and the
--     stock ledger are written ONLY by SECURITY DEFINER functions. Direct client
--     INSERT/UPDATE is denied, so the trusted code path cannot be bypassed.
--   * An employee sees own profile, assigned jobs and own notifications only.
--   * A cashier can operate the POS (through RPC) but cannot alter catalogue
--     prices, approve expenses, see the ledger or change roles.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Explicit grants. RLS decides *which rows*; grants decide *which verbs*.
-- -----------------------------------------------------------------------------
do $$
declare
  t record;
  fn record;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and c.relname not like 'pg_%'
  loop
    execute format('revoke all on table public.%I from anon', t.relname);
    execute format('grant select on table public.%I to authenticated', t.relname);
  end loop;

  -- Business RPCs: authenticated only (never anon).
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
  loop
    execute format('revoke all on function %s from public, anon', fn.sig);
    execute format('grant execute on function %s to authenticated, service_role', fn.sig);
  end loop;
end
$$;

-- Column level hardening: nothing privileged lives in public.profiles today.
-- (Supabase keeps password hashes in auth.users, which is never exposed.)
revoke select on public.document_counters from authenticated;
grant select on public.document_counters to authenticated;

-- -----------------------------------------------------------------------------
-- 1. Identity and configuration
-- -----------------------------------------------------------------------------
drop policy if exists profiles_admin_write on public.profiles;
create policy profiles_admin_write on public.profiles
  for update to authenticated
  using (public.is_admin_or_above() and role <> 'owner')
  with check (public.is_admin_or_above() and role <> 'owner');

drop policy if exists profiles_owner_delete on public.profiles;
create policy profiles_owner_delete on public.profiles
  for delete to authenticated
  using (public.is_owner());

drop policy if exists business_settings_insert_owner on public.business_settings;
create policy business_settings_insert_owner on public.business_settings
  for insert to authenticated with check (public.is_owner());

drop policy if exists system_settings_write_owner on public.system_settings;
create policy system_settings_write_owner on public.system_settings
  for all to authenticated
  using (public.is_owner())
  with check (public.is_owner());

-- Audit logs are append-only and readable by administrators only.
drop policy if exists audit_logs_no_client_update on public.audit_logs;
create policy audit_logs_no_client_update on public.audit_logs
  for update to authenticated using (false) with check (false);

drop policy if exists audit_logs_no_client_delete on public.audit_logs;
create policy audit_logs_no_client_delete on public.audit_logs
  for delete to authenticated using (false);

-- -----------------------------------------------------------------------------
-- 2. Inventory: catalogue managed by managers, ledger by functions
-- -----------------------------------------------------------------------------
drop policy if exists categories_write on public.categories;
create policy categories_write on public.categories
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists units_write on public.units;
create policy units_write on public.units
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists products_insert on public.products;
create policy products_insert on public.products
  for insert to authenticated
  with check (public.can_operate_pos());

drop policy if exists products_update on public.products;
create policy products_update on public.products
  for update to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists products_delete on public.products;
create policy products_delete on public.products
  for delete to authenticated
  using (public.is_admin_or_above());

drop policy if exists product_barcodes_write on public.product_barcodes;
create policy product_barcodes_write on public.product_barcodes
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

-- Stock ledger: read-only for staff. Movement inserts happen only inside
-- SECURITY DEFINER functions (the policies below are intentionally absent for
-- inserts by clients).
drop policy if exists stock_movements_insert on public.stock_movements;
create policy stock_movements_insert on public.stock_movements
  for insert to authenticated
  with check (false);

drop policy if exists stock_movements_no_update on public.stock_movements;
create policy stock_movements_no_update on public.stock_movements
  for update to authenticated using (false) with check (false);

drop policy if exists stock_counts_write on public.stock_counts;
create policy stock_counts_write on public.stock_counts
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists stock_count_items_write on public.stock_count_items;
create policy stock_count_items_write on public.stock_count_items
  for all to authenticated
  using (public.can_operate_pos())
  with check (public.can_operate_pos());

-- -----------------------------------------------------------------------------
-- 3. Purchasing
-- -----------------------------------------------------------------------------
drop policy if exists suppliers_write on public.suppliers;
create policy suppliers_write on public.suppliers
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists purchase_orders_write on public.purchase_orders;
create policy purchase_orders_write on public.purchase_orders
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists purchase_order_items_write on public.purchase_order_items;
create policy purchase_order_items_write on public.purchase_order_items
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists goods_receipts_write on public.goods_receipts;
create policy goods_receipts_write on public.goods_receipts
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists goods_receipt_items_write on public.goods_receipt_items;
create policy goods_receipt_items_write on public.goods_receipt_items
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists supplier_payments_write on public.supplier_payments;
create policy supplier_payments_write on public.supplier_payments
  for all to authenticated
  using (public.is_admin_or_above())
  with check (public.is_admin_or_above());

-- -----------------------------------------------------------------------------
-- 4. Customers
-- -----------------------------------------------------------------------------
drop policy if exists customers_insert on public.customers;
create policy customers_insert on public.customers
  for insert to authenticated
  with check (public.can_operate_pos());

drop policy if exists customers_update on public.customers;
create policy customers_update on public.customers
  for update to authenticated
  using (public.can_operate_pos())
  with check (public.can_operate_pos());

drop policy if exists customers_delete on public.customers;
create policy customers_delete on public.customers
  for delete to authenticated
  using (public.is_admin_or_above());

-- -----------------------------------------------------------------------------
-- 5. Sales, payments, refunds, receipts, cash
--    Commercial documents are written exclusively through SECURITY DEFINER RPCs.
-- -----------------------------------------------------------------------------
drop policy if exists sales_no_client_insert on public.sales;
create policy sales_no_client_insert on public.sales
  for insert to authenticated with check (false);

drop policy if exists sales_no_client_update on public.sales;
create policy sales_no_client_update on public.sales
  for update to authenticated using (false) with check (false);

drop policy if exists sales_no_client_delete on public.sales;
create policy sales_no_client_delete on public.sales
  for delete to authenticated using (false);

drop policy if exists sale_items_no_client_write on public.sale_items;
create policy sale_items_no_client_write on public.sale_items
  for all to authenticated using (false) with check (false);

drop policy if exists payments_no_client_write on public.payments;
create policy payments_no_client_write on public.payments
  for all to authenticated using (false) with check (false);

drop policy if exists payment_attempts_no_client_write on public.payment_attempts;
create policy payment_attempts_no_client_write on public.payment_attempts
  for all to authenticated using (false) with check (false);

drop policy if exists payment_allocations_no_client_write on public.payment_allocations;
create policy payment_allocations_no_client_write on public.payment_allocations
  for all to authenticated using (false) with check (false);

drop policy if exists payment_callbacks_no_client_write on public.payment_callbacks;
create policy payment_callbacks_no_client_write on public.payment_callbacks
  for all to authenticated using (false) with check (false);

drop policy if exists refunds_no_client_write on public.refunds;
create policy refunds_no_client_write on public.refunds
  for all to authenticated using (false) with check (false);

drop policy if exists refund_items_no_client_write on public.refund_items;
create policy refund_items_no_client_write on public.refund_items
  for all to authenticated using (false) with check (false);

drop policy if exists receipts_no_client_write on public.receipts;
create policy receipts_no_client_write on public.receipts
  for all to authenticated using (false) with check (false);

drop policy if exists receipt_prints_insert on public.receipt_prints;
create policy receipt_prints_insert on public.receipt_prints
  for insert to authenticated with check (public.is_staff());

drop policy if exists cash_sessions_write on public.cash_sessions;
create policy cash_sessions_write on public.cash_sessions
  for update to authenticated
  using (public.can_view_financials())
  with check (public.can_view_financials());

drop policy if exists cash_movements_insert on public.cash_movements;
create policy cash_movements_insert on public.cash_movements
  for insert to authenticated with check (public.can_view_financials());

-- -----------------------------------------------------------------------------
-- 6. Services and operations
-- -----------------------------------------------------------------------------
drop policy if exists services_write on public.services;
create policy services_write on public.services
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists service_jobs_insert on public.service_jobs;
create policy service_jobs_insert on public.service_jobs
  for insert to authenticated with check (public.can_operate_pos());

drop policy if exists service_jobs_update on public.service_jobs;
create policy service_jobs_update on public.service_jobs
  for update to authenticated
  using (
    public.is_manager_or_above()
    or assigned_to = auth.uid()
    or received_by = auth.uid()
    or created_by = auth.uid()
  )
  with check (
    public.is_manager_or_above()
    or assigned_to = auth.uid()
    or received_by = auth.uid()
    or created_by = auth.uid()
  );

drop policy if exists service_jobs_delete on public.service_jobs;
create policy service_jobs_delete on public.service_jobs
  for delete to authenticated using (public.is_admin_or_above());

drop policy if exists service_job_items_write on public.service_job_items;
create policy service_job_items_write on public.service_job_items
  for all to authenticated
  using (public.can_operate_pos())
  with check (public.can_operate_pos());

drop policy if exists job_status_history_insert on public.job_status_history;
create policy job_status_history_insert on public.job_status_history
  for insert to authenticated with check (public.is_staff());

drop policy if exists employees_write on public.employees;
create policy employees_write on public.employees
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists shifts_write on public.shifts;
create policy shifts_write on public.shifts
  for all to authenticated
  using (public.is_admin_or_above())
  with check (public.is_admin_or_above());

drop policy if exists attendance_write on public.attendance;
create policy attendance_write on public.attendance
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists workstations_write on public.workstations;
create policy workstations_write on public.workstations
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists workstation_sessions_write on public.workstation_sessions;
create policy workstation_sessions_write on public.workstation_sessions
  for all to authenticated
  using (public.can_operate_pos())
  with check (public.can_operate_pos());

-- -----------------------------------------------------------------------------
-- 7. Finance: strictly read-only for clients
-- -----------------------------------------------------------------------------
drop policy if exists accounts_write on public.accounts;
create policy accounts_write on public.accounts
  for all to authenticated
  using (public.is_owner())
  with check (public.is_owner());

drop policy if exists journal_entries_no_client_write on public.journal_entries;
create policy journal_entries_no_client_write on public.journal_entries
  for all to authenticated using (false) with check (false);

drop policy if exists ledger_entries_no_client_write on public.ledger_entries;
create policy ledger_entries_no_client_write on public.ledger_entries
  for all to authenticated using (false) with check (false);

drop policy if exists expense_categories_write on public.expense_categories;
create policy expense_categories_write on public.expense_categories
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists expenses_insert on public.expenses;
create policy expenses_insert on public.expenses
  for insert to authenticated
  with check (public.is_manager_or_above() or recorded_by = auth.uid());

drop policy if exists expenses_update on public.expenses;
create policy expenses_update on public.expenses
  for update to authenticated
  using (public.is_manager_or_above() or (recorded_by = auth.uid() and status = 'draft'))
  with check (public.is_manager_or_above() or (recorded_by = auth.uid() and status = 'draft'));

drop policy if exists expenses_delete on public.expenses;
create policy expenses_delete on public.expenses
  for delete to authenticated
  using (public.is_owner() and status in ('draft', 'rejected'));

drop policy if exists assets_write on public.assets;
create policy assets_write on public.assets
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

drop policy if exists maintenance_records_write on public.maintenance_records;
create policy maintenance_records_write on public.maintenance_records
  for all to authenticated
  using (public.is_manager_or_above())
  with check (public.is_manager_or_above());

-- -----------------------------------------------------------------------------
-- 8. Notifications: users control only their own inbox and devices
-- -----------------------------------------------------------------------------
drop policy if exists notification_events_no_client_write on public.notification_events;
create policy notification_events_no_client_write on public.notification_events
  for all to authenticated using (false) with check (false);

drop policy if exists notifications_no_client_insert on public.notifications;
create policy notifications_no_client_insert on public.notifications
  for insert to authenticated with check (false);

drop policy if exists notifications_no_client_delete on public.notifications;
create policy notifications_no_client_delete on public.notifications
  for delete to authenticated using (recipient_id = auth.uid());

drop policy if exists notification_delivery_logs_no_client_write on public.notification_delivery_logs;
create policy notification_delivery_logs_no_client_write on public.notification_delivery_logs
  for all to authenticated using (false) with check (false);

-- -----------------------------------------------------------------------------
-- 9. Employee scoping: own work only
-- -----------------------------------------------------------------------------
drop policy if exists service_jobs_employee_scope on public.service_jobs;
create policy service_jobs_employee_scope on public.service_jobs
  for select to authenticated
  using (
    public.has_min_role('cashier')
    or assigned_to = auth.uid()
    or received_by = auth.uid()
    or created_by = auth.uid()
  );

drop policy if exists sales_employee_scope on public.sales;
create policy sales_employee_scope on public.sales
  for select to authenticated
  using (
    public.has_min_role('cashier')
    or cashier_id = auth.uid()
  );

-- -----------------------------------------------------------------------------
-- 10. Storage buckets and object policies
-- -----------------------------------------------------------------------------
-- Guarded: every Supabase project has storage.buckets, but the same SQL is also used to
-- set a project up from a single pasted file, and one missing table there would abort the
-- whole script and leave a half-applied schema.
do $$
begin
  if exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values
      ('product-images', 'product-images', true, 5242880, array['image/png', 'image/jpeg', 'image/webp']),
      ('expense-receipts', 'expense-receipts', false, 10485760, array['image/png', 'image/jpeg', 'application/pdf']),
      ('business-logos', 'business-logos', true, 2097152, array['image/png', 'image/jpeg', 'image/svg+xml']),
      ('asset-documents', 'asset-documents', false, 10485760, array['image/png', 'image/jpeg', 'application/pdf']),
      ('receipt-attachments', 'receipt-attachments', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg'])
    on conflict (id) do nothing;
  end if;
end
$$;

do $$
begin
  if exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'objects') then
    if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'staff_read_product_images') then
      create policy staff_read_product_images on storage.objects
        for select to authenticated
        using (bucket_id in ('product-images', 'business-logos'));
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'managers_write_catalogue_images') then
      create policy managers_write_catalogue_images on storage.objects
        for insert to authenticated
        with check (bucket_id in ('product-images', 'business-logos') and public.is_manager_or_above());
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'managers_update_catalogue_images') then
      create policy managers_update_catalogue_images on storage.objects
        for update to authenticated
        using (bucket_id in ('product-images', 'business-logos') and public.is_manager_or_above());
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'finance_read_receipts') then
      create policy finance_read_receipts on storage.objects
        for select to authenticated
        using (
          bucket_id in ('expense-receipts', 'asset-documents', 'receipt-attachments')
          and (public.can_view_financials() or owner = auth.uid())
        );
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'staff_write_receipts') then
      create policy staff_write_receipts on storage.objects
        for insert to authenticated
        with check (
          bucket_id in ('expense-receipts', 'asset-documents', 'receipt-attachments')
          and public.is_staff()
        );
    end if;
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 11. Verification views for the security test suite
-- -----------------------------------------------------------------------------
create or replace view public.security_audit_summary as
select
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity) as tables_without_rls,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
     and not exists (select 1 from pg_policy p where p.polrelid = c.oid)) as tables_without_policies,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'))
    as definer_functions_without_search_path,
  (select count(*) from information_schema.columns
   where table_schema = 'public' and data_type in ('real', 'double precision')) as float_money_columns;

comment on view public.security_audit_summary is
  'Machine-checkable security invariants. Every value must be zero.';
