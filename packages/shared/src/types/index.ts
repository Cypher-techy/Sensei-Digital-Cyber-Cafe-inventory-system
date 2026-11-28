/**
 * Domain types shared by the web app, the Android app and the API layer.
 * These mirror the Supabase schema; money is always a decimal string coming
 * from PostgreSQL NUMERIC, never a JavaScript float.
 */
import type {
  AccountStatus,
  AppRole,
  ExpenseStatus,
  JobStatus,
  JobPaymentStatus,
  NotificationCategory,
  PaymentMethod,
  PaymentStatus,
  PricingMethod,
  SalePaymentStatus,
  SaleStatus,
  StockMovementType,
} from "../constants/index";

/** PostgreSQL NUMERIC serialises as a string through PostgREST. */
export type Money = string;
export type Quantity = string;

export interface Profile {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: AppRole;
  status: AccountStatus;
  avatar_url: string | null;
  must_change_password: boolean;
  last_seen_at: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BusinessSettings {
  id: boolean;
  business_name: string;
  legal_name: string | null;
  phone: string | null;
  email: string | null;
  address_line: string | null;
  city: string | null;
  currency: string;
  currency_symbol: string;
  timezone: string;
  tax_enabled: boolean;
  receipt_prefix: string;
  receipt_footer: string | null;
  logo_url: string | null;
  low_stock_threshold: Quantity;
  allow_negative_stock: boolean;
  pending_sale_expiry_minutes: number;
  max_discount_percent_cashier: Quantity;
  max_discount_percent_manager: Quantity;
  mpesa_enabled: boolean;
  mpesa_shortcode: string | null;
  mpesa_environment: "sandbox" | "production";
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  applies_to: "product" | "service" | "both";
  colour: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface Unit {
  id: string;
  code: string;
  name: string;
  allows_fraction: boolean;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  category_id: string | null;
  category?: Pick<Category, "id" | "name"> | null;
  unit_id: string | null;
  image_url: string | null;
  cost_price: Money;
  retail_price: Money;
  wholesale_price: Money | null;
  stock_quantity: Quantity;
  reserved_quantity: Quantity;
  reorder_level: Quantity;
  track_stock: boolean;
  is_active: boolean;
  is_sellable: boolean;
  created_at: string;
  updated_at: string;
}

export type StockStatus = "in_stock" | "low_stock" | "out_of_stock" | "untracked";

export interface ProductWithStatus extends Product {
  stock_status: StockStatus;
  available_quantity: Quantity;
}

export interface StockMovement {
  id: string;
  product_id: string;
  movement_type: StockMovementType;
  quantity_delta: Quantity;
  quantity_before: Quantity;
  quantity_after: Quantity;
  unit_cost: Money | null;
  total_cost: Money | null;
  reference_type: string | null;
  reference_id: string | null;
  reason: string | null;
  performed_by: string | null;
  created_at: string;
}

export interface Customer {
  id: string;
  customer_code: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  company_name: string | null;
  loyalty_points: Quantity;
  discount_percent: Quantity;
  credit_limit: Money;
  outstanding_balance: Money;
  credit_enabled: boolean;
  is_walk_in: boolean;
  is_active: boolean;
  created_at: string;
}

export interface SaleItem {
  id: string;
  sale_id: string;
  item_kind: "product" | "service";
  product_id: string | null;
  service_id: string | null;
  service_job_id: string | null;
  description: string;
  sku: string | null;
  quantity: Quantity;
  unit_price: Money;
  unit_cost: Money;
  discount_amount: Money;
  line_total: Money;
  line_profit: Money;
}

export interface Payment {
  id: string;
  payment_number: string;
  sale_id: string;
  method: PaymentMethod;
  status: PaymentStatus;
  amount: Money;
  currency: string;
  reference: string | null;
  provider_reference: string | null;
  amount_received: Money;
  change_given: Money;
  payer_phone: string | null;
  confirmed_at: string | null;
  failure_reason: string | null;
  created_at: string;
}

export interface Sale {
  id: string;
  sale_number: string;
  customer_id: string;
  customer?: Pick<Customer, "id" | "full_name" | "phone" | "customer_code"> | null;
  cashier_id: string | null;
  cashier?: Pick<Profile, "id" | "full_name"> | null;
  status: SaleStatus;
  payment_status: SalePaymentStatus;
  subtotal: Money;
  discount_total: Money;
  tax_total: Money;
  total: Money;
  amount_paid: Money;
  amount_due: Money;
  change_given: Money;
  credit_amount: Money;
  cost_total: Money;
  gross_profit: Money;
  item_count: Quantity;
  notes: string | null;
  hold_label: string | null;
  created_at: string;
  completed_at: string | null;
  expires_at: string | null;
  items?: SaleItem[];
  payments?: Payment[];
  receipt?: Receipt;
}

export interface Receipt {
  id: string;
  receipt_number: string;
  sale_id: string;
  format: "thermal_58" | "thermal_80" | "pdf_a4";
  verification_code: string;
  snapshot: ReceiptSnapshot;
  printed_count: number;
  last_printed_at: string | null;
  created_at: string;
}

export interface ReceiptSnapshot {
  business: {
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    city: string | null;
    logo_url: string | null;
    footer: string | null;
    currency_symbol: string;
    tax_enabled: boolean;
  };
  sale: {
    sale_number: string;
    status: SaleStatus;
    payment_status: SalePaymentStatus;
    created_at: string;
    subtotal: Money;
    discount_total: Money;
    tax_total: Money;
    total: Money;
    amount_paid: Money;
    amount_due: Money;
    change_given: Money;
  };
  customer: { name: string; phone: string | null; code: string | null };
  cashier: { name: string; role: AppRole } | null;
  items: Array<{
    description: string;
    kind: "product" | "service";
    quantity: Quantity;
    unit_price: Money;
    discount: Money;
    line_total: Money;
  }>;
  payments: Array<{
    method: PaymentMethod;
    status: PaymentStatus;
    amount: Money;
    reference: string | null;
    confirmed_at: string | null;
  }>;
}

export interface Service {
  id: string;
  service_code: string;
  name: string;
  description: string | null;
  category_id: string | null;
  pricing_method: PricingMethod;
  unit_price: Money;
  minimum_charge: Money;
  supports_print_options: boolean;
  color_price: Money | null;
  bw_price: Money | null;
  duplex_surcharge: Money;
  requires_assignment: boolean;
  estimated_minutes: number | null;
  is_active: boolean;
  is_sellable: boolean;
  sort_order: number;
}

export interface ServiceJob {
  id: string;
  job_number: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  service_id: string | null;
  service_name: string;
  description: string | null;
  status: JobStatus;
  payment_status: JobPaymentStatus;
  quantity: Quantity;
  unit_price: Money;
  pages: number | null;
  copies: number;
  paper_size: string;
  colour_mode: "black_white" | "colour" | null;
  duplex: boolean;
  quoted_total: Money;
  final_total: Money;
  amount_paid: Money;
  assigned_to: string | null;
  assigned_profile?: Pick<Profile, "id" | "full_name"> | null;
  received_at: string;
  expected_at: string | null;
  completed_at: string | null;
  priority: "low" | "normal" | "high" | "urgent";
  notes: string | null;
  created_at: string;
}

export interface Supplier {
  id: string;
  supplier_code: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  payment_terms_days: number;
  credit_limit: Money;
  balance: Money;
  is_active: boolean;
}

export interface PurchaseOrder {
  id: string;
  po_number: string;
  supplier_id: string;
  supplier?: Pick<Supplier, "id" | "name"> | null;
  status: "draft" | "submitted" | "partially_received" | "received" | "cancelled" | "closed";
  order_date: string;
  expected_date: string | null;
  subtotal: Money;
  discount_total: Money;
  total: Money;
  amount_paid: Money;
  balance: Money;
  notes: string | null;
  created_at: string;
  items?: PurchaseOrderItem[];
}

export interface PurchaseOrderItem {
  id: string;
  purchase_order_id: string;
  product_id: string;
  description: string | null;
  quantity_ordered: Quantity;
  quantity_received: Quantity;
  unit_cost: Money;
  discount_amount: Money;
  line_total: Money;
  product?: Pick<Product, "id" | "name" | "sku"> | null;
}

export interface Expense {
  id: string;
  expense_number: string;
  category_id: string;
  category?: Pick<ExpenseCategory, "id" | "name"> | null;
  description: string;
  amount: Money;
  payment_method: PaymentMethod;
  reference: string | null;
  expense_date: string;
  status: ExpenseStatus;
  attachment_url: string | null;
  recorded_by: string | null;
  recorder?: Pick<Profile, "id" | "full_name"> | null;
  approved_by: string | null;
  approved_at: string | null;
  notes: string | null;
  created_at: string;
}

export interface ExpenseCategory {
  id: string;
  name: string;
  slug: string;
  account_id: string | null;
  is_active: boolean;
}

export interface Employee {
  id: string;
  profile_id: string | null;
  employee_number: string;
  full_name: string;
  job_title: string | null;
  department: string | null;
  phone: string | null;
  email: string | null;
  hire_date: string;
  contract_type: string;
  basic_salary: Money;
  is_active: boolean;
}

export interface Asset {
  id: string;
  asset_number: string;
  name: string;
  category: string;
  serial_number: string | null;
  model: string | null;
  purchase_date: string | null;
  purchase_cost: Money;
  current_value: Money;
  warranty_expiry: string | null;
  condition: "new" | "good" | "fair" | "poor" | "faulty";
  status: "active" | "in_repair" | "retired" | "lost" | "disposed";
  total_repair_cost: Money;
  notes: string | null;
}

export interface Workstation {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: "available" | "in_use" | "maintenance" | "offline";
  hourly_rate: Money;
  per_minute_rate: Money;
  minimum_minutes: number;
  location: string | null;
}

export interface WorkstationSession {
  id: string;
  workstation_id: string;
  customer_id: string | null;
  customer_name: string | null;
  started_at: string;
  ended_at: string | null;
  minutes_used: Quantity | null;
  billable_minutes: Quantity | null;
  rate_per_hour: Money;
  amount: Money;
  status: "active" | "completed" | "cancelled";
}

export interface AppNotification {
  id: string;
  event_id: string | null;
  recipient_id: string;
  category: NotificationCategory;
  severity: "info" | "success" | "warning" | "critical";
  title: string;
  body: string;
  data: Record<string, unknown>;
  reference_type: string | null;
  reference_id: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface NotificationPreference {
  id: string;
  profile_id: string;
  category: NotificationCategory;
  in_app_enabled: boolean;
  push_enabled: boolean;
  sound_enabled: boolean;
  vibration_enabled: boolean;
  minimum_severity: "info" | "success" | "warning" | "critical";
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
}

export interface CashSession {
  id: string;
  session_number: string;
  cashier_id: string;
  cashier?: Pick<Profile, "id" | "full_name"> | null;
  opened_at: string;
  closed_at: string | null;
  status: "open" | "closed" | "reconciled";
  opening_float: Money;
  expected_cash: Money;
  counted_cash: Money | null;
  variance: Money | null;
  total_cash_sales: Money;
  total_mpesa: Money;
  total_card: Money;
  total_bank: Money;
  total_refunds: Money;
  total_expenses: Money;
  notes: string | null;
}

export interface AuditLog {
  id: number;
  actor_id: string | null;
  actor_role: AppRole | null;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  description: string | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// RPC contracts
// ---------------------------------------------------------------------------

export interface CheckoutItemInput {
  kind: "product" | "service";
  product_id?: string;
  service_id?: string;
  service_job_id?: string;
  quantity: number;
  unit_price?: number;
  discount?: number;
  pages?: number;
  copies?: number;
  colour_mode?: "black_white" | "colour";
  duplex?: boolean;
}

export interface CheckoutPaymentInput {
  method: PaymentMethod;
  amount: number;
  phone?: string;
  reference?: string;
}

export interface CheckoutInput {
  customer_id?: string | null;
  items: CheckoutItemInput[];
  discount_total?: number;
  payments: CheckoutPaymentInput[];
  cash_tendered?: number;
  hold?: boolean;
  resume_sale_id?: string;
  hold_label?: string;
  notes?: string;
}

export interface CheckoutResult {
  sale_id: string;
  sale_number: string;
  status: SaleStatus;
  payment_status: SalePaymentStatus;
  subtotal: Money;
  discount_total: Money;
  tax_total: Money;
  total: Money;
  amount_paid: Money;
  amount_due: Money;
  change_given: Money;
  credit_amount?: Money;
  payment_pending: boolean;
  receipt_number?: string;
  receipt_verification_code?: string;
  payments: Array<{
    id: string;
    method: PaymentMethod;
    status: PaymentStatus;
    amount: Money;
    reference: string | null;
    payer_phone?: string | null;
  }>;
  idempotent_replay: boolean;
  held?: boolean;
}

export interface MpesaStkResponse {
  payment_id: string;
  sale_id: string;
  checkout_request_id: string;
  merchant_request_id: string;
  customer_message: string;
  status: "awaiting_confirmation";
}

export interface DashboardMetrics {
  period_from: string;
  period_to: string;
  total_sales: Money;
  sales_count: number;
  today_sales: Money;
  week_sales: Money;
  month_sales: Money;
  gross_sales: Money;
  net_sales: Money;
  total_refunds: Money;
  total_discounts: Money;
  cost_of_goods: Money;
  gross_profit: Money;
  operating_expenses: Money;
  net_profit: Money;
  cash_received: Money;
  mpesa_confirmed: Money;
  card_received: Money;
  bank_received: Money;
  mpesa_pending: Money;
  mpesa_pending_count: number;
  customer_credit_outstanding: Money;
  supplier_balance_outstanding: Money;
  inventory_cost_value: Money;
  inventory_retail_value: Money;
  total_products: number;
  low_stock_products: number;
  out_of_stock_products: number;
  active_customers: number;
  active_staff: number;
  open_jobs: number;
  ledger_balanced: boolean;
}

export interface SalesTrendPoint {
  day: string;
  sales_total: Money;
  sale_count: number;
  gross_profit: Money;
  refunds: Money;
}

export interface PaymentMethodBreakdown {
  method: PaymentMethod;
  payment_count: number;
  total_amount: Money;
  share_percent: Money;
}

export interface ProductPerformance {
  product_id: string | null;
  sku: string;
  product_name: string;
  units_sold: Quantity;
  revenue: Money;
  cost: Money;
  profit: Money;
  current_stock: Quantity;
}

export interface ServicePerformance {
  service_id: string | null;
  service_name: string;
  units_sold: Quantity;
  revenue: Money;
  job_count: number;
}

export interface EmployeePerformance {
  cashier_id: string | null;
  full_name: string;
  role: AppRole;
  sale_count: number;
  sales_total: Money;
  average_sale: Money;
  jobs_completed: number;
}

export interface ExpenseBreakdown {
  category_id: string;
  category_name: string;
  expense_count: number;
  total_amount: Money;
}

export interface InventoryStatusRow {
  status: StockStatus;
  product_count: number;
  stock_units: Quantity;
  cost_value: Money;
  retail_value: Money;
}

// ---------------------------------------------------------------------------
// API envelope
// ---------------------------------------------------------------------------

export interface ApiError {
  error: {
    code: string;
    message: string;
    details?: unknown;
    request_id?: string;
  };
}

export interface Paginated<T> {
  data: T[];
  pagination: {
    page: number;
    page_size: number;
    total: number;
    total_pages: number;
  };
}
