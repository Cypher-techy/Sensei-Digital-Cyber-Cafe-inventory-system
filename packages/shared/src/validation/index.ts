/**
 * Zod schemas shared by the web API routes, the web forms and the Android app.
 * The API validates with these; the clients reuse them for inline feedback.
 */
import { z } from "zod";
import {
  ACCOUNT_STATUSES,
  ASSET_CATEGORIES,
  ASSET_CONDITIONS,
  EXPENSE_STATUSES,
  JOB_STATUSES,
  KENYAN_MSISDN_REGEX,
  NOTIFICATION_CATEGORIES,
  PAPER_SIZES,
  PAYMENT_METHODS,
  PRICING_METHODS,
  ROLES,
} from "../constants/index";

/** Normalise a Kenyan phone number to 2547XXXXXXXX / 2541XXXXXXXX. */
export function normaliseKenyanPhone(input: string | null | undefined): string | null {
  if (!input) return null;
  const digits = String(input).replace(/\D/g, "");
  if (/^254[17]\d{8}$/.test(digits)) return digits;
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
  if (/^[17]\d{8}$/.test(digits)) return `254${digits}`;
  return null;
}

export const kenyanPhoneSchema = z
  .string()
  .trim()
  .min(1, "Phone number is required")
  .refine((value) => KENYAN_MSISDN_REGEX.test(value.replace(/\s|-/g, "")), {
    message: "Enter a valid Kenyan number, e.g. 0712 345 678",
  })
  .transform((value) => normaliseKenyanPhone(value) ?? value);

export const optionalKenyanPhoneSchema = z
  .union([z.literal(""), z.string().trim()])
  .optional()
  .transform((value) => (value ? normaliseKenyanPhone(value) ?? value : null));

/** Money as a non-negative number with at most two decimals. */
export const moneySchema = z
  .coerce
  .number({ message: "Enter an amount" })
  .min(0, "Amount cannot be negative")
  .max(99_999_999.99, "Amount is too large")
  .refine((value) => Number.isFinite(value), "Enter a valid amount")
  .transform((value) => Math.round(value * 100) / 100);

export const positiveMoneySchema = moneySchema.refine((value) => value > 0, "Amount must be greater than zero");

export const quantitySchema = z
  .coerce
  .number({ message: "Enter a quantity" })
  .positive("Quantity must be greater than zero")
  .max(1_000_000, "Quantity is too large");

export const percentSchema = z.coerce.number().min(0).max(100, "Cannot exceed 100%");

export const uuidSchema = z.string().uuid("Invalid identifier");
export const optionalUuidSchema = z
  .union([z.literal(""), z.string().uuid()])
  .nullable()
  .optional()
  .transform((value) => (value === "" || value === undefined ? null : value));

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((value) => !Number.isNaN(Date.parse(value)), "Invalid date");

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
export const signInSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export const passwordSchema = z
  .string()
  .min(10, "Use at least 10 characters")
  .regex(/[a-zA-Z]/, "Include at least one letter")
  .regex(/\d/, "Include at least one number");

export const signUpSchema = z
  .object({
    full_name: z.string().trim().min(2, "Enter your full name").max(120),
    email: z.string().trim().toLowerCase().email("Enter a valid email address"),
    phone: optionalKenyanPhoneSchema,
    password: passwordSchema,
    confirm_password: z.string(),
  })
  .refine((data) => data.password === data.confirm_password, {
    message: "Passwords do not match",
    path: ["confirm_password"],
  });

export const updateProfileSchema = z.object({
  full_name: z.string().trim().min(2, "Enter your full name").max(120),
  phone: optionalKenyanPhoneSchema,
  avatar_url: z.string().url().nullable().optional(),
});

// ---------------------------------------------------------------------------
// Products and inventory
// ---------------------------------------------------------------------------
export const productSchema = z.object({
  sku: z.string().trim().min(1, "SKU is required").max(64),
  name: z.string().trim().min(2, "Product name is required").max(200),
  description: z.string().trim().max(2000).optional().nullable(),
  category_id: optionalUuidSchema,
  unit_id: optionalUuidSchema,
  image_url: z.string().url().nullable().optional(),
  cost_price: moneySchema,
  retail_price: moneySchema,
  wholesale_price: moneySchema.nullable().optional(),
  reorder_level: z.coerce.number().min(0).default(5),
  track_stock: z.boolean().default(true),
  is_active: z.boolean().default(true),
  is_sellable: z.boolean().default(true),
  barcodes: z.array(z.string().trim().min(3).max(64)).max(10).optional(),
});

export const productUpdateSchema = productSchema.partial();

export const categorySchema = z.object({
  name: z.string().trim().min(2, "Category name is required").max(80),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and dashes"),
  description: z.string().trim().max(500).optional().nullable(),
  applies_to: z.enum(["product", "service", "both"]).default("both"),
  colour: z.string().trim().max(20).optional().nullable(),
  is_active: z.boolean().default(true),
});

export const stockInSchema = z.object({
  product_id: uuidSchema,
  quantity: quantitySchema,
  unit_cost: moneySchema.optional(),
  reason: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(1000).optional(),
  idempotency_key: z.string().trim().max(120).optional(),
});

export const stockOutSchema = z.object({
  product_id: uuidSchema,
  quantity: quantitySchema,
  movement_type: z.enum(["adjustment_out", "damage", "purchase_return", "transfer_out"]).default("adjustment_out"),
  reason: z.string().trim().min(3, "Give a reason for the movement").max(200),
  notes: z.string().trim().max(1000).optional(),
  idempotency_key: z.string().trim().max(120).optional(),
});

export const stockAdjustSchema = z.object({
  product_id: uuidSchema,
  counted_quantity: z.coerce.number().min(0, "Counted quantity cannot be negative"),
  reason: z.string().trim().min(3, "Give a reason for the adjustment").max(200),
});

export const stockMovementQuerySchema = z.object({
  product_id: optionalUuidSchema,
  movement_type: z.string().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const productQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  category_id: optionalUuidSchema,
  status: z.enum(["all", "in_stock", "low_stock", "out_of_stock", "inactive"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(24),
  sort: z.enum(["name", "stock", "price", "updated", "best_selling"]).default("name"),
  direction: z.enum(["asc", "desc"]).default("asc"),
});

// ---------------------------------------------------------------------------
// POS
// ---------------------------------------------------------------------------
export const checkoutItemSchema = z
  .object({
    kind: z.enum(["product", "service"]),
    product_id: optionalUuidSchema,
    service_id: optionalUuidSchema,
    service_job_id: optionalUuidSchema,
    quantity: z.coerce.number().positive("Quantity must be greater than zero"),
    unit_price: z.coerce.number().min(0).optional(),
    discount: z.coerce.number().min(0).optional(),
    pages: z.coerce.number().int().positive().optional(),
    copies: z.coerce.number().int().positive().optional(),
    colour_mode: z.enum(["black_white", "colour"]).optional(),
    duplex: z.boolean().optional(),
  })
  .refine((item) => (item.kind === "product" ? Boolean(item.product_id) : Boolean(item.service_id)), {
    message: "Select a product or a service",
    path: ["product_id"],
  })
  .refine((item) => !(item.kind === "service" && item.pages && item.pages > 0) || item.service_id, {
    message: "Printing requires a service",
    path: ["service_id"],
  });

export const checkoutPaymentSchema = z
  .object({
    method: z.enum(PAYMENT_METHODS),
    amount: positiveMoneySchema,
    phone: z.string().trim().optional(),
    reference: z.string().trim().max(120).optional(),
  })
  .refine((payment) => payment.method !== "mpesa" || Boolean(payment.phone), {
    message: "M-Pesa requires the customer phone number",
    path: ["phone"],
  })
  .refine((payment) => payment.method !== "mpesa" || KENYAN_MSISDN_REGEX.test((payment.phone ?? "").replace(/\s|-/g, "")), {
    message: "Enter a valid Safaricom number",
    path: ["phone"],
  })
  .refine(
    (payment) => !["card", "bank_transfer"].includes(payment.method) || Boolean(payment.reference && payment.reference.length >= 3),
    { message: "A transaction reference is required", path: ["reference"] }
  );

export const checkoutSchema = z.object({
  customer_id: optionalUuidSchema,
  items: z.array(checkoutItemSchema).min(1, "Add at least one item").max(200),
  discount_total: z.coerce.number().min(0).default(0),
  payments: z.array(checkoutPaymentSchema).max(6).default([]),
  cash_tendered: z.coerce.number().min(0).optional(),
  hold: z.boolean().default(false),
  hold_label: z.string().trim().max(60).optional(),
  resume_sale_id: optionalUuidSchema,
  notes: z.string().trim().max(1000).optional(),
  idempotency_key: z.string().trim().min(8, "Idempotency key is required").max(120),
});

export const cancelSaleSchema = z.object({
  reason: z.string().trim().min(5, "Explain why this sale is being cancelled").max(300),
});

export const refundItemSchema = z.object({
  sale_item_id: uuidSchema,
  quantity: z.coerce.number().positive(),
});

export const refundSchema = z.object({
  sale_id: uuidSchema,
  amount: positiveMoneySchema,
  method: z.enum(PAYMENT_METHODS),
  reason: z.string().trim().min(5, "Explain the refund reason").max(300),
  items: z.array(refundItemSchema).max(200).default([]),
  restock: z.boolean().default(true),
});

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------
export const initiatePaymentSchema = z.object({
  payment_id: uuidSchema,
  phone: z.string().trim().optional(),
});

export const paymentStatusQuerySchema = z.object({
  payment_id: optionalUuidSchema,
  sale_id: optionalUuidSchema,
  checkout_request_id: z.string().trim().optional(),
});

export const reconcileSchema = z.object({
  attempt_id: uuidSchema,
  force_query: z.boolean().default(true),
});

// ---------------------------------------------------------------------------
// Services and jobs
// ---------------------------------------------------------------------------
export const serviceSchema = z.object({
  service_code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2, "Service name is required").max(160),
  description: z.string().trim().max(1000).optional().nullable(),
  category_id: optionalUuidSchema,
  pricing_method: z.enum(PRICING_METHODS),
  unit_price: moneySchema,
  minimum_charge: moneySchema.default(0),
  supports_print_options: z.boolean().default(false),
  color_price: moneySchema.nullable().optional(),
  bw_price: moneySchema.nullable().optional(),
  duplex_surcharge: moneySchema.default(0),
  requires_assignment: z.boolean().default(false),
  estimated_minutes: z.coerce.number().int().min(0).optional().nullable(),
  is_active: z.boolean().default(true),
  is_sellable: z.boolean().default(true),
});

export const jobSchema = z.object({
  customer_id: optionalUuidSchema,
  customer_name: z.string().trim().max(160).optional().nullable(),
  customer_phone: optionalKenyanPhoneSchema,
  service_id: uuidSchema,
  description: z.string().trim().min(3, "Describe the job").max(2000),
  quantity: z.coerce.number().positive().default(1),
  pages: z.coerce.number().int().positive().optional().nullable(),
  copies: z.coerce.number().int().positive().default(1),
  paper_size: z.enum(PAPER_SIZES).default("A4"),
  colour_mode: z.enum(["black_white", "colour"]).optional().nullable(),
  duplex: z.boolean().default(false),
  unit_price: moneySchema.optional(),
  quoted_total: moneySchema.default(0),
  assigned_to: optionalUuidSchema,
  expected_at: z.string().datetime().optional().nullable(),
  priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const jobStatusSchema = z.object({
  status: z.enum(JOB_STATUSES),
  notes: z.string().trim().max(500).optional(),
});

export const jobQuerySchema = z.object({
  // "active" = anything not yet completed or cancelled (the shop floor view).
  status: z.enum([...JOB_STATUSES, "all", "active"]).default("all"),
  assigned_to: optionalUuidSchema,
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
});

// ---------------------------------------------------------------------------
// Purchasing
// ---------------------------------------------------------------------------
export const supplierSchema = z.object({
  supplier_code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2, "Supplier name is required").max(160),
  contact_name: z.string().trim().max(120).optional().nullable(),
  phone: optionalKenyanPhoneSchema,
  email: z.union([z.literal(""), z.string().email()]).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  city: z.string().trim().max(80).optional().nullable(),
  kra_pin: z.string().trim().max(20).optional().nullable(),
  payment_terms_days: z.coerce.number().int().min(0).max(365).default(0),
  credit_limit: moneySchema.default(0),
  is_active: z.boolean().default(true),
});

export const purchaseOrderItemSchema = z.object({
  product_id: uuidSchema,
  description: z.string().trim().max(300).optional().nullable(),
  quantity_ordered: quantitySchema,
  unit_cost: moneySchema,
  discount_amount: moneySchema.default(0),
});

export const purchaseOrderSchema = z.object({
  supplier_id: uuidSchema,
  expected_date: isoDateSchema.optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  items: z.array(purchaseOrderItemSchema).min(1, "Add at least one line"),
});

export const goodsReceiptSchema = z.object({
  purchase_order_id: optionalUuidSchema,
  supplier_id: uuidSchema,
  invoice_number: z.string().trim().max(80).optional().nullable(),
  received_date: isoDateSchema.optional(),
  notes: z.string().trim().max(1000).optional().nullable(),
  items: z
    .array(
      z.object({
        product_id: uuidSchema,
        purchase_order_item_id: optionalUuidSchema,
        quantity_received: quantitySchema,
        unit_cost: moneySchema,
      })
    )
    .min(1, "Add at least one line"),
  post_immediately: z.boolean().default(false),
});

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------
export const customerSchema = z.object({
  full_name: z.string().trim().min(2, "Customer name is required").max(160),
  phone: optionalKenyanPhoneSchema,
  email: z.union([z.literal(""), z.string().email()]).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  company_name: z.string().trim().max(160).optional().nullable(),
  kra_pin: z.string().trim().max(20).optional().nullable(),
  credit_enabled: z.boolean().default(false),
  credit_limit: moneySchema.default(0),
  discount_percent: percentSchema.default(0),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export const customerQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
  has_credit: z.coerce.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Expenses and assets
// ---------------------------------------------------------------------------
export const expenseSchema = z.object({
  category_id: uuidSchema,
  description: z.string().trim().min(3, "Describe the expense").max(500),
  amount: positiveMoneySchema,
  payment_method: z.enum(["cash", "mpesa", "card", "bank_transfer"]),
  reference: z.string().trim().max(120).optional().nullable(),
  expense_date: isoDateSchema.optional(),
  supplier_id: optionalUuidSchema,
  attachment_url: z.string().url().optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export const expenseReviewSchema = z.object({
  status: z.enum(EXPENSE_STATUSES),
  rejection_reason: z.string().trim().max(500).optional(),
});

export const expenseQuerySchema = z.object({
  status: z.enum([...EXPENSE_STATUSES, "all"]).default("all"),
  category_id: optionalUuidSchema,
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(20),
});

export const assetSchema = z.object({
  asset_number: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2, "Asset name is required").max(160),
  category: z.enum(ASSET_CATEGORIES),
  serial_number: z.string().trim().max(120).optional().nullable(),
  model: z.string().trim().max(120).optional().nullable(),
  manufacturer: z.string().trim().max(120).optional().nullable(),
  location: z.string().trim().max(120).optional().nullable(),
  purchase_date: isoDateSchema.optional().nullable(),
  purchase_cost: moneySchema.default(0),
  warranty_expiry: isoDateSchema.optional().nullable(),
  condition: z.enum(ASSET_CONDITIONS).default("good"),
  status: z.enum(["active", "in_repair", "retired", "lost", "disposed"]).default("active"),
  notes: z.string().trim().max(1000).optional().nullable(),
});

// ---------------------------------------------------------------------------
// Employees, users and roles
// ---------------------------------------------------------------------------
export const employeeSchema = z.object({
  profile_id: optionalUuidSchema,
  employee_number: z.string().trim().min(1, "Employee number is required").max(40),
  full_name: z.string().trim().min(2, "Employee name is required").max(160),
  job_title: z.string().trim().max(120).optional().nullable(),
  department: z.string().trim().max(120).optional().nullable(),
  phone: optionalKenyanPhoneSchema,
  email: z.union([z.literal(""), z.string().email()]).optional().nullable(),
  national_id: z.string().trim().max(30).optional().nullable(),
  hire_date: isoDateSchema.optional(),
  contract_type: z.enum(["permanent", "contract", "casual", "intern", "probation"]).default("permanent"),
  basic_salary: moneySchema.default(0),
  is_active: z.boolean().default(true),
});

export const inviteUserSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  full_name: z.string().trim().min(2, "Enter the user's full name").max(120),
  phone: optionalKenyanPhoneSchema,
  role: z.enum(ROLES.filter((role) => role !== "owner") as ["admin", "manager", "cashier", "employee"]),
});

export const changeRoleSchema = z.object({
  profile_id: uuidSchema,
  role: z.enum(["admin", "manager", "cashier", "employee"]),
  reason: z.string().trim().min(3, "Give a reason for the role change").max(300),
});

export const changeStatusSchema = z.object({
  profile_id: uuidSchema,
  status: z.enum(ACCOUNT_STATUSES),
  reason: z.string().trim().min(3, "Give a reason").max(300),
});

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
export const registerDeviceSchema = z.object({
  token: z
    .string()
    .trim()
    .refine((value) => value.startsWith("ExponentPushToken[") || value.startsWith("ExpoPushToken["), {
      message: "Invalid Expo push token",
    }),
  platform: z.enum(["android", "ios", "web"]).default("android"),
  device_name: z.string().trim().max(120).optional(),
  app_version: z.string().trim().max(40).optional(),
});

export const markReadSchema = z.object({
  notification_ids: z.array(uuidSchema).max(200).optional(),
  mark_all: z.boolean().default(false),
});

export const notificationPreferenceSchema = z.object({
  category: z.enum(NOTIFICATION_CATEGORIES),
  in_app_enabled: z.boolean().optional(),
  push_enabled: z.boolean().optional(),
  sound_enabled: z.boolean().optional(),
  vibration_enabled: z.boolean().optional(),
  quiet_hours_enabled: z.boolean().optional(),
  quiet_hours_start: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional(),
  quiet_hours_end: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional(),
  minimum_severity: z.enum(["info", "success", "warning", "critical"]).optional(),
});

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------
export const reportQuerySchema = z.object({
  preset: z
    .enum(["today", "yesterday", "last_7_days", "last_30_days", "this_month", "previous_month", "custom"])
    .default("last_30_days"),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  format: z.enum(["json", "pdf", "excel"]).default("json"),
  report: z
    .enum([
      "dashboard",
      "sales",
      "payments",
      "products",
      "services",
      "employees",
      "expenses",
      "inventory",
      "cash",
      "mpesa",
      "customers",
      "suppliers",
      "profit",
    ])
    .default("dashboard"),
});

export type SignInInput = z.infer<typeof signInSchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
export type ProductInput = z.infer<typeof productSchema>;
export type CheckoutFormInput = z.input<typeof checkoutSchema>;
export type CheckoutPayload = z.output<typeof checkoutSchema>;
export type JobInput = z.infer<typeof jobSchema>;
export type CustomerInput = z.infer<typeof customerSchema>;
export type ExpenseInput = z.infer<typeof expenseSchema>;
export type ReportQuery = z.infer<typeof reportQuerySchema>;
