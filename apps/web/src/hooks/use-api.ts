"use client";

/**
 * TanStack Query hooks over the web API routes.
 * Every mutation invalidates the queries it can affect so screens never show
 * stale money.
 */
import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/query-keys";
import type {
  Asset,
  AppNotification,
  AuditLog,
  CashSession,
  Category,
  Customer,
  DashboardMetrics,
  Employee,
  Expense,
  ExpenseCategory,
  JobStatus,
  NotificationPreference,
  Paginated,
  Payment,
  Product,
  PurchaseOrder,
  Sale,
  Service,
  ServiceJob,
  StockMovement,
  Supplier,
  Unit,
  Workstation,
  WorkstationSession,
} from "@sensei/shared";

type Query = Record<string, string | number | boolean | undefined>;

function toSearch(query: Query): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === "" || value === "all") continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

function notifyError(error: unknown): void {
  if (error instanceof ApiClientError) {
    toast.error(error.message);
    return;
  }
  toast.error("Something went wrong. Please try again.");
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
export interface DashboardResponse {
  role: string;
  restricted: boolean;
  range: { from: string; to: string };
  metrics: DashboardMetrics | null;
  trend: Array<{ day?: string; sale_date?: string; sales_total: string | number; sale_count?: number; transaction_count?: number; gross_profit?: string | number }>;
  payment_methods: Array<{ method: string; total_amount: string | number; payment_count: number }>;
  top_products: Array<Record<string, unknown>>;
  top_services: Array<Record<string, unknown>>;
  employee_performance: Array<Record<string, unknown>>;
  inventory_status: Array<{ status: string; product_count: number; stock_units: string | number; cost_value: string | number; retail_value: string | number }>;
  recent_sales: Array<Record<string, unknown>>;
  recent_expenses: Array<Record<string, unknown>>;
  recent_movements: Array<Record<string, unknown>>;
}

export function useDashboard(preset = "last_30_days", custom?: { from?: string; to?: string }) {
  return useQuery({
    queryKey: queryKeys.dashboard(preset, custom?.from, custom?.to),
    queryFn: () =>
      apiFetch<DashboardResponse>(`/dashboard?preset=${preset}${custom?.from ? `&from=${custom.from}` : ""}${custom?.to ? `&to=${custom.to}` : ""}`),
    staleTime: 30_000,
  });
}

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------
export type ProductRow = Product & { stock_status: string; available_quantity: string; category?: { id: string; name: string } | null };

export function useProducts(query: Query, options?: Partial<UseQueryOptions<Paginated<ProductRow>>>) {
  return useQuery({
    queryKey: queryKeys.products(query),
    queryFn: () => apiFetch<Paginated<ProductRow>>(`/products${toSearch(query)}`),
    staleTime: 20_000,
    ...options,
  });
}

export function useProduct(id: string | null) {
  return useQuery({
    queryKey: queryKeys.product(id ?? "none"),
    queryFn: () => apiFetch<{ product: ProductRow; barcodes: Array<{ id: string; barcode: string; is_primary: boolean }>; recent_movements: StockMovement[] }>(`/products/${id}`),
    enabled: Boolean(id),
  });
}

export function useCategories() {
  return useQuery({
    queryKey: queryKeys.categories,
    queryFn: () => apiFetch<{ categories: Category[] }>("/categories"),
    staleTime: 5 * 60_000,
  });
}

export function useUnits() {
  return useQuery({
    queryKey: queryKeys.units,
    queryFn: () => apiFetch<{ units: Unit[] }>("/units"),
    staleTime: 10 * 60_000,
  });
}

export function useCreateProduct() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => apiFetch<{ product: Product }>("/products", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Product added to the catalogue");
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: notifyError,
  });
}

export function useUpdateProduct(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => apiFetch<{ product: Product }>(`/products/${id}`, { method: "PATCH", body: input }),
    onSuccess: () => {
      toast.success("Product updated");
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.product(id) });
    },
    onError: notifyError,
  });
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------
export type StockMovementRow = {
  movement_id: string;
  created_at: string;
  product_name: string;
  sku: string;
  movement_type: string;
  quantity_delta: string | number;
  quantity_after: string | number;
  unit_cost: string | number | null;
  reference_type: string | null;
  reason: string | null;
  user_name?: string | null;
};

export function useStockMovements(query: Query) {
  return useQuery({
    queryKey: queryKeys.inventoryMovements(query),
    queryFn: () => apiFetch<{ movements: StockMovementRow[] }>(`/inventory/movements${toSearch(query)}`),
  });
}

export function useStockIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => apiFetch<{ movement: StockMovement }>("/inventory/stock-in", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Stock received and recorded in the ledger");
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: notifyError,
  });
}

export function useStockOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => apiFetch<{ movement: StockMovement }>("/inventory/stock-out", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Stock movement recorded");
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: notifyError,
  });
}

export function useAdjustStock() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => apiFetch<{ movement: StockMovement }>("/inventory/adjust", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Stock count applied");
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: notifyError,
  });
}

// ---------------------------------------------------------------------------
// Sales, payments and refunds
// ---------------------------------------------------------------------------
export type SaleRow = Sale & {
  customer?: { id: string; full_name: string; phone: string | null; customer_code: string } | null;
  cashier?: { id: string; full_name: string } | null;
  workstation_session_id?: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string | null;
};

export function useSales(query: Query) {
  return useQuery({
    queryKey: queryKeys.sales(query),
    queryFn: () => apiFetch<Paginated<SaleRow>>(`/sales${toSearch(query)}`),
    staleTime: 15_000,
  });
}

export function useSale(id: string | null) {
  return useQuery({
    queryKey: queryKeys.sale(id ?? "none"),
    queryFn: () => apiFetch<{ sale: SaleRow; receipt: Record<string, unknown> | null; refunds: Record<string, unknown>[] }>(`/sales/${id}`),
    enabled: Boolean(id),
  });
}

export function useCancelSale() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiFetch<{ sale: Sale }>(`/sales/${id}/cancel`, { method: "POST", body: { reason } }),
    onSuccess: () => {
      toast.success("Sale cancelled and stock released");
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: notifyError,
  });
}

export function useRefund() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => apiFetch<{ refund: Record<string, unknown> }>("/refunds", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Refund processed");
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["payments"] });
    },
    onError: notifyError,
  });
}

export type PaymentRow = Payment & {
  sale?: { id: string; sale_number: string; total: string | number; status: string } | null;
};

export function usePayments(query: Query) {
  return useQuery({
    queryKey: queryKeys.payments(query),
    queryFn: () => apiFetch<Paginated<PaymentRow>>(`/payments${toSearch(query)}`),
    refetchInterval: 30_000,
  });
}

export interface PaymentStatusResponse {
  payment: Payment | null;
  attempt: Record<string, unknown> | null;
  sale_status: string | null;
  payment_status: string | null;
  settled: boolean;
}

export function usePaymentStatus(params: { paymentId?: string; saleId?: string; enabled?: boolean }) {
  return useQuery({
    queryKey: ["payment-status", params.paymentId ?? "", params.saleId ?? ""],
    queryFn: () => {
      const search = new URLSearchParams();
      if (params.paymentId) search.set("payment_id", params.paymentId);
      if (params.saleId) search.set("sale_id", params.saleId);
      return apiFetch<PaymentStatusResponse>(`/payments/status?${search.toString()}`);
    },
    enabled: Boolean(params.enabled && (params.paymentId || params.saleId)),
    refetchInterval: (query) => {
      const data = query.state.data as PaymentStatusResponse | undefined;
      if (!data) return 3000;
      return data.settled || data.payment_status === "failed" ? false : 3000;
    },
  });
}

export function useInitiateMpesa() {
  return useMutation({
    mutationFn: (input: { payment_id: string; phone?: string }) =>
      apiFetch<{ attempt: Record<string, unknown>; message: string }>("/payments/initiate", { method: "POST", body: input }),
    onError: notifyError,
  });
}

export function useReconcilePayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { attempt_id: string }) =>
      apiFetch<{ result: Record<string, unknown> }>("/payments/reconcile", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("M-Pesa status checked");
      void queryClient.invalidateQueries({ queryKey: ["payments"] });
      void queryClient.invalidateQueries({ queryKey: ["payment-status"] });
    },
    onError: notifyError,
  });
}

// ---------------------------------------------------------------------------
// Customers, suppliers and purchasing
// ---------------------------------------------------------------------------
export function useCustomers(query: Query) {
  return useQuery({
    queryKey: queryKeys.customers(query),
    queryFn: () => apiFetch<Paginated<Customer>>(`/customers${toSearch(query)}`),
    staleTime: 30_000,
  });
}

export function useCustomer(id: string | null) {
  return useQuery({
    queryKey: queryKeys.customer(id ?? "none"),
    queryFn: () => apiFetch<{ customer: Customer; sales: SaleRow[]; jobs: ServiceJob[] }>(`/customers/${id}`),
    enabled: Boolean(id),
  });
}

export function useCreateCustomer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => apiFetch<{ customer: Customer }>("/customers", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Customer added");
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: notifyError,
  });
}

export function useUpdateCustomer(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => apiFetch<{ customer: Customer }>(`/customers/${id}`, { method: "PATCH", body: input }),
    onSuccess: () => {
      toast.success("Customer updated");
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.customer(id) });
    },
    onError: notifyError,
  });
}

export function useSuppliers() {
  return useQuery({
    queryKey: queryKeys.suppliers,
    queryFn: () => apiFetch<{ suppliers: Supplier[] }>("/suppliers"),
  });
}

export function useCreateSupplier() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => apiFetch<{ supplier: Supplier }>("/suppliers", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Supplier added");
      void queryClient.invalidateQueries({ queryKey: queryKeys.suppliers });
    },
    onError: notifyError,
  });
}

export function usePurchases(query: Query) {
  return useQuery({
    queryKey: queryKeys.purchases(query),
    queryFn: () => apiFetch<Paginated<PurchaseOrder>>(`/purchases${toSearch(query)}`),
  });
}

export function useCreatePurchase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => apiFetch<{ purchase: PurchaseOrder }>("/purchases", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Purchase order created");
      void queryClient.invalidateQueries({ queryKey: ["purchases"] });
    },
    onError: notifyError,
  });
}

export function useReceivePurchase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      apiFetch<{ goods_receipt: Record<string, unknown>; posted: boolean }>("/purchases/receive", { method: "POST", body: input }),
    onSuccess: (data) => {
      toast.success(data.posted ? "Goods received and stock updated" : "Goods receipt saved as a draft");
      void queryClient.invalidateQueries({ queryKey: ["purchases"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: notifyError,
  });
}

export function usePostGoodsReceipt() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (goodsReceiptId: string) =>
      apiFetch<{ goods_receipt: Record<string, unknown> }>("/purchases/post", {
        method: "POST",
        body: { goods_receipt_id: goodsReceiptId },
      }),
    onSuccess: () => {
      toast.success("Goods receipt posted");
      void queryClient.invalidateQueries({ queryKey: ["purchases"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
    },
    onError: notifyError,
  });
}

// ---------------------------------------------------------------------------
// Services and jobs
// ---------------------------------------------------------------------------
export function useServices() {
  return useQuery({
    queryKey: queryKeys.services,
    queryFn: () => apiFetch<{ services: Service[] }>("/services"),
    staleTime: 60_000,
  });
}

export type JobRow = ServiceJob & {
  assigned_profile?: { id: string; full_name: string } | null;
};

export function useJobs(query: Query) {
  return useQuery({
    queryKey: queryKeys.jobs(query),
    queryFn: () => apiFetch<Paginated<JobRow>>(`/jobs${toSearch(query)}`),
    refetchInterval: 45_000,
  });
}

export function useJob(id: string | null) {
  return useQuery({
    queryKey: queryKeys.job(id ?? "none"),
    queryFn: () => apiFetch<{ job: ServiceJob; history: Array<Record<string, unknown>>; items: Array<Record<string, unknown>> }>(`/jobs/${id}`),
    enabled: Boolean(id),
  });
}

export function useCreateJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => apiFetch<{ job: ServiceJob }>("/jobs", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Job created and queued");
      void queryClient.invalidateQueries({ queryKey: ["jobs"] });
    },
    onError: notifyError,
  });
}

export function useUpdateJobStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, notes }: { id: string; status: JobStatus; notes?: string }) =>
      apiFetch<{ job: ServiceJob }>(`/jobs/${id}/status`, { method: "POST", body: { status, notes } }),
    onSuccess: (data) => {
      toast.success(`Job moved to ${data.job.status.replace("_", " ")}`);
      void queryClient.invalidateQueries({ queryKey: ["jobs"] });
      void queryClient.invalidateQueries({ queryKey: ["job"] });
    },
    onError: notifyError,
  });
}

export function useAssignJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, assignedTo }: { id: string; assignedTo: string | null }) =>
      apiFetch<{ job: ServiceJob }>(`/jobs/${id}/assign`, { method: "POST", body: { assigned_to: assignedTo } }),
    onSuccess: () => {
      toast.success("Job assignment updated");
      void queryClient.invalidateQueries({ queryKey: ["jobs"] });
    },
    onError: notifyError,
  });
}

// ---------------------------------------------------------------------------
// Expenses, employees, assets
// ---------------------------------------------------------------------------
export function useExpenses(query: Query) {
  return useQuery({
    queryKey: queryKeys.expenses(query),
    queryFn: () => apiFetch<Paginated<Expense>>(`/expenses${toSearch(query)}`),
  });
}

export function useExpenseCategories() {
  return useQuery({
    queryKey: queryKeys.expenseCategories,
    queryFn: () => apiFetch<{ categories: ExpenseCategory[] }>("/expenses/categories"),
    staleTime: 10 * 60_000,
  });
}

export function useCreateExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      apiFetch<{ expense: Expense; requires_approval: boolean }>("/expenses", { method: "POST", body: input }),
    onSuccess: (data) => {
      toast.success(data.requires_approval ? "Expense submitted for approval" : "Expense recorded");
      void queryClient.invalidateQueries({ queryKey: ["expenses"] });
    },
    onError: notifyError,
  });
}

export function useReviewExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, rejection_reason }: { id: string; status: "approved" | "rejected"; rejection_reason?: string }) =>
      apiFetch<{ expense: Expense }>(`/expenses/${id}/review`, { method: "POST", body: { status, rejection_reason } }),
    onSuccess: () => {
      toast.success("Expense reviewed");
      void queryClient.invalidateQueries({ queryKey: ["expenses"] });
    },
    onError: notifyError,
  });
}

export function useEmployees() {
  return useQuery({
    queryKey: queryKeys.employees,
    queryFn: () => apiFetch<{ employees: Employee[] }>("/employees"),
  });
}

export function useAssets(query: Query) {
  return useQuery({
    queryKey: queryKeys.assets(query),
    queryFn: () => apiFetch<Paginated<Asset>>(`/assets${toSearch(query)}`),
  });
}

// ---------------------------------------------------------------------------
// Administration
// ---------------------------------------------------------------------------
export type StaffProfile = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: string;
  status: string;
  last_login_at: string | null;
  created_at: string;
};

export function useUsers() {
  return useQuery({
    queryKey: queryKeys.users,
    queryFn: () => apiFetch<{ users: StaffProfile[] }>("/users"),
  });
}

export function useInviteUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      apiFetch<{ user: { id: string; email: string; full_name: string; role: string; temporary_password: string }; message: string }>(
        "/users/invite",
        { method: "POST", body: input }
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.users });
    },
    onError: notifyError,
  });
}

export function useChangeRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { profile_id: string; role: string; reason: string }) =>
      apiFetch<{ profile: StaffProfile }>("/users/role", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Role updated and audited");
      void queryClient.invalidateQueries({ queryKey: queryKeys.users });
    },
    onError: notifyError,
  });
}

export function useChangeStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { profile_id: string; status: string; reason: string }) =>
      apiFetch<{ profile: StaffProfile }>("/users/status", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Account status updated");
      void queryClient.invalidateQueries({ queryKey: queryKeys.users });
    },
    onError: notifyError,
  });
}

export function useAuditLogs(query: Query) {
  return useQuery({
    queryKey: queryKeys.auditLogs(query),
    queryFn: () => apiFetch<Paginated<AuditLog>>(`/audit-logs${toSearch(query)}`),
  });
}

export function useCashSessions(query: Query) {
  return useQuery({
    queryKey: queryKeys.cash(query),
    queryFn: () => apiFetch<{ sessions: CashSession[] }>(`/cash${toSearch(query)}`),
  });
}

export function useCloseCashSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { session_id: string; counted_cash: number; notes?: string }) =>
      apiFetch<{ session: CashSession }>("/cash/close", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Cash session reconciled");
      void queryClient.invalidateQueries({ queryKey: ["cash"] });
    },
    onError: notifyError,
  });
}

// ---------------------------------------------------------------------------
// Workstations
// ---------------------------------------------------------------------------
export type WorkstationRow = Workstation & {
  status?: string;
  active_session: (WorkstationSession & { customer?: { id: string; full_name: string } | null }) | null;
};

export function useWorkstations() {
  return useQuery({
    queryKey: queryKeys.workstations,
    queryFn: () => apiFetch<{ workstations: WorkstationRow[] }>("/workstations"),
    refetchInterval: 30_000,
  });
}

export function useStartSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { workstation_id: string; customer_name?: string; planned_minutes?: number }) =>
      apiFetch<{ session: WorkstationSession }>("/workstations/sessions/start", { method: "POST", body: input }),
    onSuccess: () => {
      toast.success("Session started");
      void queryClient.invalidateQueries({ queryKey: queryKeys.workstations });
    },
    onError: notifyError,
  });
}

export function useEndSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { session_id: string }) =>
      apiFetch<{ session: WorkstationSession }>("/workstations/sessions/end", { method: "POST", body: input }),
    onSuccess: (data) => {
      toast.success(`Session ended · bill KSh ${Number(data.session.amount ?? 0).toFixed(2)}`);
      void queryClient.invalidateQueries({ queryKey: queryKeys.workstations });
    },
    onError: notifyError,
  });
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
export interface NotificationPage {
  data: AppNotification[];
  pagination: { page: number; page_size: number; total: number; total_pages: number };
  unread_count: number;
}

export function useNotifications(query: { unread_only?: boolean; page?: number; page_size?: number } = {}) {
  return useQuery({
    queryKey: queryKeys.notifications(query as Query),
    queryFn: () => apiFetch<NotificationPage>(`/notifications${toSearch(query as Query)}`),
    refetchInterval: 60_000,
  });
}

export function useMarkNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { notification_ids?: string[]; mark_all?: boolean }) =>
      apiFetch<{ updated: number }>("/notifications/read", { method: "POST", body: input }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: notifyError,
  });
}

export function useNotificationPreferences() {
  return useQuery({
    queryKey: queryKeys.notificationPreferences,
    queryFn: () => apiFetch<{ preferences: NotificationPreference[] }>("/notifications/preferences"),
  });
}

export function useUpdateNotificationPreference() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      apiFetch<{ preference: NotificationPreference }>("/notifications/preferences", { method: "PATCH", body: input }),
    onSuccess: () => {
      toast.success("Notification preference saved");
      void queryClient.invalidateQueries({ queryKey: queryKeys.notificationPreferences });
    },
    onError: notifyError,
  });
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export function useBusinessSettings() {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => apiFetch<{ settings: Record<string, unknown> }>("/settings"),
  });
}

export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      apiFetch<{ settings: Record<string, unknown> }>("/settings", { method: "PATCH", body: input }),
    onSuccess: () => {
      toast.success("Settings saved");
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
    onError: notifyError,
  });
}
