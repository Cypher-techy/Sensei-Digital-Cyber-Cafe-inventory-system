/**
 * Shared business constants for web and Android.
 * Single source of truth for enums, labels and configuration.
 */

export const BUSINESS = {
  name: "Sensei Digital Cyber Cafe",
  currency: "KES",
  currencySymbol: "KSh",
  timezone: "Africa/Nairobi",
  locale: "en-KE",
} as const;

/**
 * Tax is switched off for this business (not VAT registered). Sales still carry a
 * `tax_total` column, and it must always be zero — the database harness and the
 * fixed-configuration SQL test both assert it.
 */
export const TAX_ENABLED = false;
export const TAX_RATE = 0;

export const ROLES = ["owner", "admin", "manager", "cashier", "employee"] as const;
export type AppRole = (typeof ROLES)[number];

export const ROLE_LABELS: Record<AppRole, string> = {
  owner: "Owner",
  admin: "Administrator",
  manager: "Manager",
  cashier: "Cashier",
  employee: "Employee",
};

export const ROLE_RANK: Record<AppRole, number> = {
  owner: 50,
  admin: 40,
  manager: 30,
  cashier: 20,
  employee: 10,
};

export const ACCOUNT_STATUSES = ["active", "suspended", "deactivated"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const PAYMENT_METHODS = ["cash", "mpesa", "card", "bank_transfer", "customer_credit"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  mpesa: "M-Pesa",
  card: "Card",
  bank_transfer: "Bank Transfer",
  customer_credit: "Customer Credit",
};

export const PAYMENT_STATUSES = [
  "pending",
  "successful",
  "failed",
  "cancelled",
  "reversed",
  "refunded",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const SALE_STATUSES = [
  "held",
  "pending_payment",
  "completed",
  "cancelled",
  "refunded",
  "partially_refunded",
] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

export const SALE_PAYMENT_STATUSES = ["unpaid", "partial", "paid", "refunded"] as const;
export type SalePaymentStatus = (typeof SALE_PAYMENT_STATUSES)[number];

export const SALE_STATUS_LABELS: Record<SaleStatus, string> = {
  held: "Held",
  pending_payment: "Awaiting payment",
  completed: "Completed",
  cancelled: "Cancelled",
  refunded: "Refunded",
  partially_refunded: "Partially refunded",
};

export const JOB_STATUSES = ["received", "in_progress", "waiting", "completed", "cancelled"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  received: "Received",
  in_progress: "In progress",
  waiting: "Waiting",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const JOB_PAYMENT_STATUSES = ["unpaid", "partial", "paid"] as const;
export type JobPaymentStatus = (typeof JOB_PAYMENT_STATUSES)[number];

export const JOB_STATUS_FLOW: Record<JobStatus, JobStatus[]> = {
  received: ["in_progress", "waiting", "cancelled"],
  in_progress: ["waiting", "completed", "cancelled"],
  waiting: ["in_progress", "completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export const PRICING_METHODS = [
  "per_page",
  "per_document",
  "per_minute",
  "per_hour",
  "per_job",
  "per_unit",
  "quotation",
] as const;
export type PricingMethod = (typeof PRICING_METHODS)[number];

export const PRICING_METHOD_LABELS: Record<PricingMethod, string> = {
  per_page: "Per page",
  per_document: "Per document",
  per_minute: "Per minute",
  per_hour: "Per hour",
  per_job: "Per job",
  per_unit: "Per unit",
  quotation: "Custom quotation",
};

export const STOCK_MOVEMENT_TYPES = [
  "opening_stock",
  "purchase_receipt",
  "sale",
  "sale_reversal",
  "adjustment_in",
  "adjustment_out",
  "damage",
  "customer_return",
  "purchase_return",
  "transfer_in",
  "transfer_out",
] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const STOCK_MOVEMENT_LABELS: Record<StockMovementType, string> = {
  opening_stock: "Opening stock",
  purchase_receipt: "Goods received",
  sale: "Sale",
  sale_reversal: "Sale reversal",
  adjustment_in: "Adjustment in",
  adjustment_out: "Adjustment out",
  damage: "Damaged",
  customer_return: "Customer return",
  purchase_return: "Purchase return",
  transfer_in: "Transfer in",
  transfer_out: "Transfer out",
};

export const EXPENSE_STATUSES = ["draft", "pending_approval", "approved", "rejected", "reimbursed"] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const EXPENSE_STATUS_LABELS: Record<ExpenseStatus, string> = {
  draft: "Draft",
  pending_approval: "Pending approval",
  approved: "Approved",
  rejected: "Rejected",
  reimbursed: "Reimbursed",
};

export const NOTIFICATION_CATEGORIES = [
  "sale_completed",
  "mpesa_payment",
  "cash_payment",
  "card_payment",
  "bank_transfer",
  "refund",
  "sale_cancelled",
  "expense",
  "stock_adjustment",
  "low_stock",
  "out_of_stock",
  "customer_credit",
  "employee_activity",
  "daily_summary",
  "end_of_day",
  "job_update",
  "payment_failed",
  "system",
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, string> = {
  sale_completed: "Sales",
  mpesa_payment: "M-Pesa payments",
  cash_payment: "Cash payments",
  card_payment: "Card payments",
  bank_transfer: "Bank transfers",
  refund: "Refunds",
  sale_cancelled: "Cancelled sales",
  expense: "Expenses",
  stock_adjustment: "Stock adjustments",
  low_stock: "Low stock alerts",
  out_of_stock: "Out of stock alerts",
  customer_credit: "Customer credit",
  employee_activity: "Employee activity",
  daily_summary: "Daily summaries",
  end_of_day: "End of day",
  job_update: "Job updates",
  payment_failed: "Failed payments",
  system: "System",
};

export const UNITS = ["pcs", "ream", "rim", "box", "pack", "dozen", "kg", "litre", "page", "hour", "minute", "job"] as const;

export const PAPER_SIZES = ["A4", "A3", "A5", "Legal", "Letter", "Other"] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];

export const ASSET_CATEGORIES = [
  "computer",
  "laptop",
  "printer",
  "photocopier",
  "scanner",
  "router",
  "laminator",
  "ups",
  "furniture",
  "network",
  "other",
] as const;

export const ASSET_CONDITIONS = ["new", "good", "fair", "poor", "faulty"] as const;
export type AssetCondition = (typeof ASSET_CONDITIONS)[number];

export const ASSET_STATUSES = ["active", "in_repair", "retired", "lost", "disposed"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

export const DATE_RANGE_PRESETS = [
  "today",
  "yesterday",
  "last_7_days",
  "last_30_days",
  "this_month",
  "previous_month",
  "custom",
] as const;
export type DateRangePreset = (typeof DATE_RANGE_PRESETS)[number];

export const DATE_RANGE_LABELS: Record<DateRangePreset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  last_7_days: "Last 7 days",
  last_30_days: "Last 30 days",
  this_month: "This month",
  previous_month: "Previous month",
  custom: "Custom range",
};

/** Maximum discount a cashier may apply without manager approval. */
export const DISCOUNT_LIMITS = {
  cashier: 5,
  manager: 25,
} as const;

/** Kenyan mobile prefix validation (Safaricom / general M-Pesa). */
export const KENYAN_MSISDN_REGEX = /^(?:\+?254|0)(?:7|1)\d{8}$/;

/** Navigation sections for the web sidebar and mobile drawer. */
export const NAV_SECTIONS = [
  {
    label: "Overview",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: "layout-dashboard", roles: ROLES },
      { label: "Notifications", href: "/notifications", icon: "bell", roles: ROLES },
    ],
  },
  {
    label: "Operations",
    items: [
      { label: "POS", href: "/pos", icon: "shopping-cart", roles: ["owner", "admin", "manager", "cashier"] },
      { label: "Sales", href: "/sales", icon: "receipt", roles: ["owner", "admin", "manager", "cashier"] },
      { label: "Inventory", href: "/inventory", icon: "package", roles: ROLES },
      { label: "Services & Jobs", href: "/services", icon: "printer", roles: ROLES },
      { label: "Workstations", href: "/workstations", icon: "monitor", roles: ROLES },
    ],
  },
  {
    label: "Business",
    items: [
      { label: "Customers", href: "/customers", icon: "users", roles: ["owner", "admin", "manager", "cashier"] },
      { label: "Suppliers", href: "/suppliers", icon: "truck", roles: ["owner", "admin", "manager"] },
      { label: "Purchases", href: "/purchases", icon: "clipboard-list", roles: ["owner", "admin", "manager"] },
      { label: "Expenses", href: "/expenses", icon: "wallet", roles: ["owner", "admin", "manager"] },
      { label: "Employees", href: "/employees", icon: "id-card", roles: ["owner", "admin", "manager"] },
      { label: "Equipment", href: "/assets", icon: "hard-drive", roles: ["owner", "admin", "manager"] },
    ],
  },
  {
    label: "Finance",
    items: [
      { label: "Payments", href: "/payments", icon: "credit-card", roles: ["owner", "admin", "manager"] },
      { label: "Cash Management", href: "/cash", icon: "banknote", roles: ["owner", "admin", "manager"] },
      { label: "Financial Reports", href: "/reports", icon: "bar-chart-3", roles: ["owner", "admin", "manager"] },
    ],
  },
  {
    label: "Administration",
    items: [
      { label: "Users & Roles", href: "/users", icon: "shield-check", roles: ["owner", "admin"] },
      { label: "Audit Logs", href: "/audit", icon: "history", roles: ["owner", "admin"] },
      { label: "Business Settings", href: "/settings", icon: "settings", roles: ["owner"] },
    ],
  },
] as const;

/** Deep link scheme used by push notifications into the Android app. */
export const DEEP_LINK_SCHEME = "sensei";

export * from "./permissions";
