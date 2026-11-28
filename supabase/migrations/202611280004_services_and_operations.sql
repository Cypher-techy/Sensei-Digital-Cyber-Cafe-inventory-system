-- =============================================================================
-- 202611280004_services_and_operations.sql
-- -----------------------------------------------------------------------------
-- Cyber service catalogue, job management, employees, shifts, attendance,
-- workstations and internet session billing.
--
-- Operational notes:
--   * Services are priced by method (per page / minute / hour / job / unit) or a
--     custom quotation. Printing supports BW/colour, copies, paper size, duplex.
--   * A service job can be converted into a POS sale item (sale_items.service_id).
--   * Workstations record sessions only. Remote locking of Windows machines
--     requires a separate workstation agent and is explicitly out of scope.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enumerated types
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'pricing_method' and n.nspname = 'public') then
    create type public.pricing_method as enum ('per_page', 'per_document', 'per_minute', 'per_hour', 'per_job', 'per_unit', 'quotation');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'job_status' and n.nspname = 'public') then
    create type public.job_status as enum ('received', 'in_progress', 'waiting', 'completed', 'cancelled');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'job_payment_status' and n.nspname = 'public') then
    create type public.job_payment_status as enum ('unpaid', 'partial', 'paid');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'print_colour_mode' and n.nspname = 'public') then
    create type public.print_colour_mode as enum ('black_white', 'colour');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'workstation_status' and n.nspname = 'public') then
    create type public.workstation_status as enum ('available', 'in_use', 'maintenance', 'offline');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where t.typname = 'attendance_status' and n.nspname = 'public') then
    create type public.attendance_status as enum ('present', 'late', 'absent', 'half_day', 'leave', 'holiday');
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Services
-- -----------------------------------------------------------------------------
create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  service_code text not null,
  name text not null,
  description text,
  category_id uuid references public.categories (id) on delete set null,
  pricing_method public.pricing_method not null default 'per_job',
  unit_price numeric(12,2) not null default 0 check (unit_price >= 0),
  minimum_charge numeric(12,2) not null default 0 check (minimum_charge >= 0),
  -- Printing specific
  supports_print_options boolean not null default false,
  color_price numeric(12,2) check (color_price is null or color_price >= 0),
  bw_price numeric(12,2) check (bw_price is null or bw_price >= 0),
  duplex_surcharge numeric(12,2) not null default 0 check (duplex_surcharge >= 0),
  requires_assignment boolean not null default false,
  estimated_minutes integer,
  is_active boolean not null default true,
  is_sellable boolean not null default true,
  sort_order integer not null default 0,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint services_name_not_blank check (char_length(trim(name)) > 0)
);

create unique index if not exists uq_services_code on public.services (lower(service_code));
create index if not exists idx_services_active on public.services (is_active, sort_order);
create index if not exists idx_services_category on public.services (category_id);

drop trigger if exists trg_services_updated_at on public.services;
create trigger trg_services_updated_at
  before update on public.services
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. Employees
-- -----------------------------------------------------------------------------
create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles (id) on delete set null,
  employee_number text not null,
  full_name text not null,
  job_title text,
  department text,
  phone text,
  email text,
  national_id text,
  kra_pin text,
  nssf_number text,
  shif_number text,
  hire_date date not null default public.local_date(),
  contract_type text not null default 'permanent'
    check (contract_type in ('permanent', 'contract', 'casual', 'intern', 'probation')),
  basic_salary numeric(12,2) not null default 0 check (basic_salary >= 0),
  is_active boolean not null default true,
  terminated_at date,
  termination_reason text,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employees_name_not_blank check (char_length(trim(full_name)) > 0)
);

create unique index if not exists uq_employees_number on public.employees (lower(employee_number));
create unique index if not exists uq_employees_profile on public.employees (profile_id)
  where profile_id is not null;
create index if not exists idx_employees_active on public.employees (is_active);

drop trigger if exists trg_employees_updated_at on public.employees;
create trigger trg_employees_updated_at
  before update on public.employees
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Service jobs
-- -----------------------------------------------------------------------------
create table if not exists public.service_jobs (
  id uuid primary key default gen_random_uuid(),
  job_number text not null,
  customer_id uuid references public.customers (id) on delete set null,
  customer_name text,
  customer_phone text,
  service_id uuid references public.services (id) on delete set null,
  service_name text not null,
  description text,
  status public.job_status not null default 'received',
  payment_status public.job_payment_status not null default 'unpaid',
  -- Quantity inputs (pages / copies / minutes / units)
  quantity numeric(14,3) not null default 1 check (quantity > 0),
  unit_price numeric(12,2) not null default 0 check (unit_price >= 0),
  pages integer check (pages is null or pages > 0),
  copies integer not null default 1 check (copies > 0),
  paper_size text not null default 'A4' check (paper_size in ('A4', 'A3', 'A5', 'Legal', 'Letter', 'Other')),
  colour_mode public.print_colour_mode,
  duplex boolean not null default false,
  quoted_total numeric(12,2) not null default 0 check (quoted_total >= 0),
  final_total numeric(12,2) not null default 0 check (final_total >= 0),
  amount_paid numeric(12,2) not null default 0 check (amount_paid >= 0),
  sale_id uuid references public.sales (id) on delete set null,
  assigned_to uuid,
  received_by uuid,
  received_at timestamptz not null default now(),
  expected_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_service_jobs_number on public.service_jobs (job_number);
create index if not exists idx_service_jobs_status on public.service_jobs (status, created_at desc);
create index if not exists idx_service_jobs_assigned on public.service_jobs (assigned_to, status);
create index if not exists idx_service_jobs_customer on public.service_jobs (customer_id);
create index if not exists idx_service_jobs_created on public.service_jobs (created_at desc);

drop trigger if exists trg_service_jobs_updated_at on public.service_jobs;
create trigger trg_service_jobs_updated_at
  before update on public.service_jobs
  for each row execute function public.set_updated_at();

create table if not exists public.service_job_items (
  id uuid primary key default gen_random_uuid(),
  service_job_id uuid not null references public.service_jobs (id) on delete cascade,
  description text not null,
  quantity numeric(14,3) not null check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  line_total numeric(12,2) generated always as (public.round_money(quantity * unit_price)) stored,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_service_job_items_job on public.service_job_items (service_job_id);

create table if not exists public.job_status_history (
  id uuid primary key default gen_random_uuid(),
  service_job_id uuid not null references public.service_jobs (id) on delete cascade,
  from_status public.job_status,
  to_status public.job_status not null,
  changed_by uuid,
  assigned_to uuid,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_job_status_history_job on public.job_status_history (service_job_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 5. Shifts and attendance
-- -----------------------------------------------------------------------------
create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  start_time time not null,
  end_time time not null,
  grace_minutes integer not null default 10 check (grace_minutes >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_shifts_updated_at on public.shifts;
create trigger trg_shifts_updated_at
  before update on public.shifts
  for each row execute function public.set_updated_at();

create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  shift_id uuid references public.shifts (id) on delete set null,
  work_date date not null default public.local_date(),
  clock_in_at timestamptz,
  clock_out_at timestamptz,
  status public.attendance_status not null default 'present',
  minutes_late integer not null default 0 check (minutes_late >= 0),
  hours_worked numeric(6,2) generated always as (
    case when clock_in_at is not null and clock_out_at is not null
      then round(extract(epoch from (clock_out_at - clock_in_at)) / 3600.0, 2)
      else null end
  ) stored,
  notes text,
  recorded_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, work_date)
);

create index if not exists idx_attendance_date on public.attendance (work_date desc);
create index if not exists idx_attendance_employee on public.attendance (employee_id, work_date desc);

drop trigger if exists trg_attendance_updated_at on public.attendance;
create trigger trg_attendance_updated_at
  before update on public.attendance
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. Workstations and internet sessions
-- -----------------------------------------------------------------------------
create table if not exists public.workstations (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null,
  description text,
  status public.workstation_status not null default 'available',
  hourly_rate numeric(12,2) not null default 0 check (hourly_rate >= 0),
  per_minute_rate numeric(12,2) not null default 0 check (per_minute_rate >= 0),
  minimum_minutes integer not null default 0 check (minimum_minutes >= 0),
  location text,
  ip_address text,
  is_active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_workstations_code on public.workstations (lower(code));

drop trigger if exists trg_workstations_updated_at on public.workstations;
create trigger trg_workstations_updated_at
  before update on public.workstations
  for each row execute function public.set_updated_at();

create table if not exists public.workstation_sessions (
  id uuid primary key default gen_random_uuid(),
  workstation_id uuid not null references public.workstations (id) on delete restrict,
  customer_id uuid references public.customers (id) on delete set null,
  customer_name text,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  planned_minutes integer,
  minutes_used numeric(10,2),
  billable_minutes numeric(10,2),
  rate_per_hour numeric(12,2) not null default 0,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  status text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  sale_id uuid references public.sales (id) on delete set null,
  started_by uuid,
  ended_by uuid,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_workstation_sessions_active
  on public.workstation_sessions (workstation_id) where status = 'active';
create index if not exists idx_workstation_sessions_ws on public.workstation_sessions (workstation_id, started_at desc);
create index if not exists idx_workstation_sessions_started on public.workstation_sessions (started_at desc);

drop trigger if exists trg_workstation_sessions_updated_at on public.workstation_sessions;
create trigger trg_workstation_sessions_updated_at
  before update on public.workstation_sessions
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 7. Link sale_items to services (declared in migration 3)
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'sale_items_service_id_fkey' and conrelid = 'public.sale_items'::regclass
  ) then
    alter table public.sale_items
      add constraint sale_items_service_id_fkey
      foreign key (service_id) references public.services (id) on delete set null;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'sale_items_service_job_id_fkey' and conrelid = 'public.sale_items'::regclass
  ) then
    alter table public.sale_items
      add constraint sale_items_service_job_id_fkey
      foreign key (service_job_id) references public.service_jobs (id) on delete set null;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'sales_workstation_session_id_fkey' and conrelid = 'public.sales'::regclass
  ) then
    alter table public.sales
      add constraint sales_workstation_session_id_fkey
      foreign key (workstation_session_id) references public.workstation_sessions (id) on delete set null;
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 8. RLS enablement and baseline read policies
-- -----------------------------------------------------------------------------
alter table public.services enable row level security;
alter table public.employees enable row level security;
alter table public.service_jobs enable row level security;
alter table public.service_job_items enable row level security;
alter table public.job_status_history enable row level security;
alter table public.shifts enable row level security;
alter table public.attendance enable row level security;
alter table public.workstations enable row level security;
alter table public.workstation_sessions enable row level security;

drop policy if exists services_read on public.services;
create policy services_read on public.services
  for select to authenticated using (public.is_staff());

drop policy if exists employees_read on public.employees;
create policy employees_read on public.employees
  for select to authenticated
  using (public.has_min_role('manager') or profile_id = auth.uid());

drop policy if exists service_jobs_read on public.service_jobs;
create policy service_jobs_read on public.service_jobs
  for select to authenticated using (public.is_staff());

drop policy if exists service_job_items_read on public.service_job_items;
create policy service_job_items_read on public.service_job_items
  for select to authenticated using (public.is_staff());

drop policy if exists job_status_history_read on public.job_status_history;
create policy job_status_history_read on public.job_status_history
  for select to authenticated using (public.is_staff());

drop policy if exists shifts_read on public.shifts;
create policy shifts_read on public.shifts
  for select to authenticated using (public.is_staff());

drop policy if exists attendance_read on public.attendance;
create policy attendance_read on public.attendance
  for select to authenticated using (
    public.has_min_role('manager')
    or exists (select 1 from public.employees e
               where e.id = attendance.employee_id and e.profile_id = auth.uid())
  );

drop policy if exists workstations_read on public.workstations;
create policy workstations_read on public.workstations
  for select to authenticated using (public.is_staff());

drop policy if exists workstation_sessions_read on public.workstation_sessions;
create policy workstation_sessions_read on public.workstation_sessions
  for select to authenticated using (public.is_staff());

-- -----------------------------------------------------------------------------
-- 9. Seed the cyber cafe service catalogue
-- -----------------------------------------------------------------------------
insert into public.services
  (service_code, name, description, category_id, pricing_method, unit_price, minimum_charge,
   supports_print_options, bw_price, color_price, requires_assignment, estimated_minutes, sort_order)
select v.service_code, v.name, v.description, c.id, v.pricing_method::public.pricing_method,
       v.unit_price, v.minimum_charge, v.supports_print_options, v.bw_price, v.color_price,
       v.requires_assignment, v.estimated_minutes, v.sort_order
from (values
  ('BW-PRINT', 'Black & White Printing', 'Monochrome document printing', 'printing', 'per_page', 5.00, 5.00, true, 5.00, null::numeric, false, 2, 10),
  ('COLOR-PRINT', 'Colour Printing', 'Full colour document printing', 'printing', 'per_page', 20.00, 20.00, true, 5.00, 20.00, false, 3, 20),
  ('PHOTOCOPY', 'Photocopying', 'Document photocopying (black & white)', 'printing', 'per_page', 3.00, 3.00, true, 3.00, null, false, 2, 30),
  ('SCANNING', 'Scanning', 'Document scanning to PDF or image', 'printing', 'per_page', 10.00, 10.00, false, null, null, false, 3, 40),
  ('TYPING', 'Typing & Document Formatting', 'Typesetting and document formatting', 'printing', 'per_page', 30.00, 50.00, false, null, null, true, 15, 50),
  ('LAMINATING', 'Laminating', 'Document lamination (A4)', 'lamination-binding', 'per_unit', 50.00, 50.00, false, null, null, false, 5, 60),
  ('BINDING', 'Binding', 'Document binding', 'lamination-binding', 'per_unit', 120.00, 120.00, false, null, null, true, 10, 70),
  ('PASSPORT-PHOTO', 'Passport Photos', 'Passport size photograph set', 'photography', 'per_unit', 250.00, 250.00, false, null, null, false, 10, 80),
  ('INTERNET', 'Internet Access (Browsing)', 'Internet browsing session', 'internet-services', 'per_hour', 60.00, 10.00, false, null, null, false, 60, 90),
  ('ONLINE-APP', 'Online Applications', 'eCitizen, KRA, HELB, university and job applications', 'internet-services', 'per_job', 100.00, 100.00, false, null, null, true, 20, 100),
  ('GRAPHIC-DESIGN', 'Graphic Design', 'Posters, cards, banners and logo design', 'photography', 'quotation', 0.00, 0.00, false, null, null, true, 120, 110),
  ('PDF-CONVERT', 'PDF Conversion', 'Convert documents to or from PDF', 'printing', 'per_document', 20.00, 20.00, false, null, null, false, 5, 120),
  ('WORD-CONVERT', 'Word Document Conversion', 'Convert documents to/from Word format', 'printing', 'per_document', 20.00, 20.00, false, null, null, false, 5, 130),
  ('CV-WRITING', 'CV / Cover Letter Writing', 'Professional CV and cover letter preparation', 'internet-services', 'per_job', 300.00, 300.00, false, null, null, true, 45, 140)
) as v(service_code, name, description, category_slug, pricing_method, unit_price, minimum_charge,
       supports_print_options, bw_price, color_price, requires_assignment, estimated_minutes, sort_order)
left join public.categories c on c.slug = v.category_slug
where not exists (select 1 from public.services s where lower(s.service_code) = lower(v.service_code));

insert into public.shifts (name, start_time, end_time, grace_minutes) values
  ('Morning', '08:00', '14:00', 10),
  ('Afternoon', '14:00', '20:00', 10),
  ('Full day', '08:00', '18:00', 15)
on conflict do nothing;
