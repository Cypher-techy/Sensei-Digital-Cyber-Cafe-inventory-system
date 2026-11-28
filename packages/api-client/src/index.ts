/**
 * Sensei Digital Cyber Cafe API client.
 *
 * Shared by the web app (same-origin) and the Android app (absolute URL + Bearer
 * token). The mobile client never talks to the database directly for business
 * operations: it uses exactly the same trusted endpoints as the web POS.
 */
import type {
  AppNotification,
  Asset,
  AuditLog,
  BusinessSettings,
  Category,
  CheckoutInput,
  CheckoutResult,
  Customer,
  DashboardMetrics,
  Employee,
  EmployeePerformance,
  Expense,
  ExpenseBreakdown,
  ExpenseCategory,
  InventoryStatusRow,
  MpesaStkResponse,
  Paginated,
  PaymentMethodBreakdown,
  Product,
  PurchaseOrder,
  Receipt,
  Sale,
  SalesTrendPoint,
  Service,
  ServiceJob,
  ServicePerformance,
  StockMovement,
  Supplier,
  Unit,
  Workstation,
  WorkstationSession,
} from "@sensei/shared";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, details?: unknown, requestId?: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  get isAuthError(): boolean {
    return this.status === 401;
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }

  get isValidationError(): boolean {
    return this.status === 422;
  }
}

export interface ApiClientOptions {
  /** Absolute base URL on mobile, "" (same origin) on web. */
  baseUrl?: string;
  /** Injected token getter so both platforms plug in their session store. */
  getAccessToken: () => Promise<string | null> | string | null;
  /** Called once when the API answers 401 so the caller can refresh or sign out. */
  onUnauthorized?: () => void | Promise<void>;
  fetchImpl?: typeof fetch;
}

export interface RequestOptions {
  signal?: AbortSignal;
  query?: Record<string, string | number | boolean | undefined | null>;
  headers?: Record<string, string>;
}

function buildQuery(query?: RequestOptions["query"]): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    params.append(key, String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function createApiClient(options: ApiClientOptions) {
  const baseUrl = (options.baseUrl ?? "").replace(/\/$/, "");
  const doFetch = options.fetchImpl ?? fetch;

  async function request<T>(
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    body?: unknown,
    requestOptions?: RequestOptions
  ): Promise<T> {
    const token = await options.getAccessToken();
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...requestOptions?.headers,
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const response = await doFetch(
      `${baseUrl}/api/v1${path}${buildQuery(requestOptions?.query)}`,
      {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: requestOptions?.signal,
        cache: "no-store",
      }
    );

    if (response.status === 204) return undefined as T;

    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { error: { code: "invalid_response", message: text.slice(0, 500) } };
      }
    }

    if (!response.ok) {
      const envelope = (payload ?? {}) as {
        error?: { code?: string; message?: string; details?: unknown; request_id?: string };
      };
      const code = envelope.error?.code ?? `http_${response.status}`;
      const message = envelope.error?.message ?? response.statusText ?? "Request failed";

      if (response.status === 401) {
        await options.onUnauthorized?.();
      }

      throw new ApiClientError(response.status, code, message, envelope.error?.details, envelope.error?.request_id);
    }

    return payload as T;
  }

  return {
    // ---------------------------------------------------------------------
    // Session and profile
    // ---------------------------------------------------------------------
    me: () =>
      request<{
        profile: import("@sensei/shared").Profile;
        permissions: string[];
        mpesa_configured?: boolean;
      }>("GET", "/me"),
    /** Exchanges a refresh token for a fresh access token (Keystore-held). */
    refreshSession: () =>
      request<{
        access_token: string;
        refresh_token: string;
        expires_at: number | null;
        profile?: import("@sensei/shared").Profile;
      }>("POST", "/auth/session/refresh"),
    /** Revokes the bearer token server-side (used by the Expo app on sign out). */
    logout: () => request<{ revoked: boolean }>("DELETE", "/auth/session"),
    updateProfile: (input: { full_name: string; phone?: string | null }) =>
      request<{ profile: import("@sensei/shared").Profile }>("PATCH", "/me", input),
    businessSettings: () => request<{ settings: BusinessSettings }>("GET", "/settings"),
    updateBusinessSettings: (input: Partial<BusinessSettings>) =>
      request<{ settings: BusinessSettings }>("PATCH", "/settings", input),

    // ---------------------------------------------------------------------
    // Dashboard and reports
    // ---------------------------------------------------------------------
    dashboard: (range: { from: string; to: string }) =>
      request<DashboardMetrics & {
        trend: SalesTrendPoint[];
        payment_methods: PaymentMethodBreakdown[];
        top_products: import("@sensei/shared").ProductPerformance[];
        top_services: ServicePerformance[];
        employee_performance: EmployeePerformance[];
        recent_sales: Sale[];
        recent_expenses: Expense[];
        recent_movements: StockMovement[];
        inventory_status: InventoryStatusRow[];
      }>("GET", "/dashboard", undefined, { query: range }),

    report: <T = unknown>(
      report: string,
      range: { from?: string; to?: string } = {},
      format: "json" | "pdf" | "excel" = "json"
    ) => request<{ report: T }>("GET", "/reports", undefined, { query: { report, format, ...range } }),

    // ---------------------------------------------------------------------
    // Catalogue and inventory
    // ---------------------------------------------------------------------
    products: (query: Record<string, string | number | boolean | undefined> = {}) =>
      request<Paginated<Product & { stock_status: string; available_quantity: string }>>(
        "GET",
        "/products",
        undefined,
        { query }
      ),
    product: (id: string) => request<{ product: Product }>("GET", `/products/${id}`),
    createProduct: (input: Record<string, unknown>) => request<{ product: Product }>("POST", "/products", input),
    updateProduct: (id: string, input: Record<string, unknown>) =>
      request<{ product: Product }>("PATCH", `/products/${id}`, input),
    lookupBarcode: (barcode: string) =>
      request<{ product: Product }>("GET", "/products/lookup", undefined, { query: { barcode } }),
    categories: () => request<{ categories: Category[] }>("GET", "/categories"),
    createCategory: (input: Record<string, unknown>) =>
      request<{ category: Category }>("POST", "/categories", input),
    units: () => request<{ units: Unit[] }>("GET", "/units"),
    stockIn: (input: Record<string, unknown>) =>
      request<{ movement: StockMovement }>("POST", "/inventory/stock-in", input),
    stockOut: (input: Record<string, unknown>) =>
      request<{ movement: StockMovement }>("POST", "/inventory/stock-out", input),
    adjustStock: (input: Record<string, unknown>) =>
      request<{ movement: StockMovement | null }>("POST", "/inventory/adjust", input),
    movements: (query: Record<string, string | number | undefined> = {}) =>
      request<{ movements: StockMovement[] }>("GET", "/inventory/movements", undefined, { query }),

    // ---------------------------------------------------------------------
    // Sales and POS
    // ---------------------------------------------------------------------
    sales: (query: Record<string, string | number | undefined> = {}) =>
      request<Paginated<Sale>>("GET", "/sales", undefined, { query }),
    sale: (id: string) =>
      request<{ sale: Sale; receipt: Receipt | null }>("GET", `/sales/${id}`),
    /** Absolute URL of the printable A4 PDF receipt for this sale. */
    receiptPdfUrl: (id: string) => `${baseUrl}/api/v1/sales/${id}/receipt.pdf`,
    /** Absolute URL of the public verification page for a receipt code. */
    verifyUrl: (code: string) => `${baseUrl}/verify/${encodeURIComponent(code)}`,
    heldSales: () => request<{ sales: Sale[] }>("GET", "/sales", undefined, { query: { status: "held" } }),
    checkout: (input: CheckoutInput & { idempotency_key: string }) =>
      request<CheckoutResult>("POST", "/sales/checkout", input),
    cancelSale: (id: string, reason: string) =>
      request<{ sale: Sale }>("POST", `/sales/${id}/cancel`, { reason }),
    refund: (input: Record<string, unknown>) => request<{ refund: unknown }>("POST", "/refunds", input),

    // ---------------------------------------------------------------------
    // Payments
    // ---------------------------------------------------------------------
    initiatePayment: (input: { payment_id: string; phone?: string }) =>
      request<MpesaStkResponse>("POST", "/payments/initiate", input),
    paymentStatus: (query: { payment_id?: string; sale_id?: string; checkout_request_id?: string }) =>
      request<{
        payment: import("@sensei/shared").Payment | null;
        attempt: unknown;
        sale_status: string;
        payment_status: string;
        settled: boolean;
      }>("GET", "/payments/status", undefined, { query }),
    reconcilePayment: (input: { attempt_id: string }) =>
      request<{ result: unknown }>("POST", "/payments/reconcile", input),
    payments: (query: Record<string, string | number | undefined> = {}) =>
      request<Paginated<import("@sensei/shared").Payment & { sale?: { sale_number: string } | null }>>(
        "GET",
        "/payments",
        undefined,
        { query }
      ),

    // ---------------------------------------------------------------------
    // Services and jobs
    // ---------------------------------------------------------------------
    services: () => request<{ services: Service[] }>("GET", "/services"),
    createService: (input: Record<string, unknown>) => request<{ service: Service }>("POST", "/services", input),
    updateService: (id: string, input: Record<string, unknown>) =>
      request<{ service: Service }>("PATCH", `/services/${id}`, input),
    jobs: (query: Record<string, string | number | undefined> = {}) =>
      request<Paginated<ServiceJob>>("GET", "/jobs", undefined, { query }),
    job: (id: string) => request<{ job: ServiceJob; history: unknown[] }>("GET", `/jobs/${id}`),
    createJob: (input: Record<string, unknown>) => request<{ job: ServiceJob }>("POST", "/jobs", input),
    updateJobStatus: (id: string, input: { status: string; notes?: string }) =>
      request<{ job: ServiceJob }>("POST", `/jobs/${id}/status`, input),
    assignJob: (id: string, profileId: string | null) =>
      request<{ job: ServiceJob }>("POST", `/jobs/${id}/assign`, { assigned_to: profileId }),

    // ---------------------------------------------------------------------
    // Customers, suppliers, purchases
    // ---------------------------------------------------------------------
    customers: (query: Record<string, string | number | boolean | undefined> = {}) =>
      request<Paginated<Customer>>("GET", "/customers", undefined, { query }),
    customer: (id: string) =>
      request<{ customer: Customer; sales: Sale[]; jobs: ServiceJob[] }>("GET", `/customers/${id}`),
    createCustomer: (input: Record<string, unknown>) => request<{ customer: Customer }>("POST", "/customers", input),
    updateCustomer: (id: string, input: Record<string, unknown>) =>
      request<{ customer: Customer }>("PATCH", `/customers/${id}`, input),
    suppliers: () => request<{ suppliers: Supplier[] }>("GET", "/suppliers"),
    createSupplier: (input: Record<string, unknown>) => request<{ supplier: Supplier }>("POST", "/suppliers", input),
    updateSupplier: (id: string, input: Record<string, unknown>) =>
      request<{ supplier: Supplier }>("PATCH", `/suppliers/${id}`, input),
    purchases: (query: Record<string, string | number | undefined> = {}) =>
      request<Paginated<PurchaseOrder>>("GET", "/purchases", undefined, { query }),
    createPurchase: (input: Record<string, unknown>) => request<{ purchase: PurchaseOrder }>("POST", "/purchases", input),
    receivePurchase: (input: Record<string, unknown>) =>
      request<{ goods_receipt: unknown }>("POST", "/purchases/receive", input),

    // ---------------------------------------------------------------------
    // Expenses, employees, assets, workstations
    // ---------------------------------------------------------------------
    expenseCategories: () => request<{ categories: ExpenseCategory[] }>("GET", "/expenses/categories"),
    expenses: (query: Record<string, string | number | undefined> = {}) =>
      request<Paginated<Expense>>("GET", "/expenses", undefined, { query }),
    createExpense: (input: Record<string, unknown>) => request<{ expense: Expense }>("POST", "/expenses", input),
    reviewExpense: (id: string, input: { status: string; rejection_reason?: string }) =>
      request<{ expense: Expense }>("POST", `/expenses/${id}/review`, input),
    employees: () => request<{ employees: Employee[] }>("GET", "/employees"),
    createEmployee: (input: Record<string, unknown>) => request<{ employee: Employee }>("POST", "/employees", input),
    assets: (query: Record<string, string | number | undefined> = {}) =>
      request<Paginated<Asset>>("GET", "/assets", undefined, { query }),
    createAsset: (input: Record<string, unknown>) => request<{ asset: Asset }>("POST", "/assets", input),
    workstations: () =>
      request<{ workstations: (Workstation & { active_session: WorkstationSession | null })[] }>(
        "GET",
        "/workstations"
      ),
    startSession: (input: { workstation_id: string; customer_id?: string | null; customer_name?: string; planned_minutes?: number }) =>
      request<{ session: WorkstationSession }>("POST", "/workstations/sessions/start", input),
    endSession: (input: { session_id: string }) =>
      request<{ session: WorkstationSession }>("POST", "/workstations/sessions/end", input),

    // ---------------------------------------------------------------------
    // Administration
    // ---------------------------------------------------------------------
    users: () => request<{ users: import("@sensei/shared").Profile[] }>("GET", "/users"),
    inviteUser: (input: Record<string, unknown>) => request<{ user: unknown }>("POST", "/users/invite", input),
    changeRole: (input: { profile_id: string; role: string; reason: string }) =>
      request<{ profile: import("@sensei/shared").Profile }>("POST", "/users/role", input),
    changeStatus: (input: { profile_id: string; status: string; reason: string }) =>
      request<{ profile: import("@sensei/shared").Profile }>("POST", "/users/status", input),
    auditLogs: (query: Record<string, string | number | undefined> = {}) =>
      request<Paginated<AuditLog>>("GET", "/audit-logs", undefined, { query }),
    cashSessions: (query: Record<string, string | number | undefined> = {}) =>
      request<{ sessions: import("@sensei/shared").CashSession[] }>("GET", "/cash", undefined, { query }),
    closeCashSession: (input: { session_id: string; counted_cash: number; notes?: string }) =>
      request<{ session: import("@sensei/shared").CashSession }>("POST", "/cash/close", input),

    // ---------------------------------------------------------------------
    // Notifications
    // ---------------------------------------------------------------------
    registerDevice: (input: { token: string; platform?: string; device_name?: string; app_version?: string }) =>
      request<{ device: unknown }>("POST", "/notifications/register-device", input),
    unregisterDevice: (token: string) =>
      request<{ deactivated: boolean }>("POST", "/notifications/unregister-device", { token }),
    notifications: (query: { unread_only?: boolean; page?: number; page_size?: number } = {}) =>
      request<{ data: AppNotification[]; pagination: { page: number; page_size: number; total: number; total_pages: number }; unread_count: number }>(
        "GET",
        "/notifications",
        undefined,
        { query }
      ),
    markNotificationsRead: (input: { notification_ids?: string[]; mark_all?: boolean }) =>
      request<{ updated: number }>("POST", "/notifications/read", input),
    notificationPreferences: () =>
      request<{ preferences: import("@sensei/shared").NotificationPreference[] }>(
        "GET",
        "/notifications/preferences"
      ),
    updateNotificationPreference: (input: Record<string, unknown>) =>
      request<{ preference: import("@sensei/shared").NotificationPreference }>(
        "PATCH",
        "/notifications/preferences",
        input
      ),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
