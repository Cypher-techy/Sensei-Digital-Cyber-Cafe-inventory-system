/**
 * Data hooks for the Android app.
 *
 * Every hook goes through `@sensei/api-client` → `/api/v1/*`, so prices, totals,
 * stock levels and permissions are computed by the server, never by the phone.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CheckoutInput } from "@sensei/shared";
import { api } from "@/lib/api";
import { qk } from "@/lib/query";
import { newIdempotencyKey } from "@/lib/utils";

/* ---------------------------------------------------------------- dates ---- */

/** Local-midnight ISO date strings for "today" in Africa/Nairobi. */
export function nairobiTodayRange(): { from: string; to: string } {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return { from: parts, to: parts };
}

export function nairobiDayRange(days: number): { from: string; to: string } {
  const today = nairobiTodayRange().to;
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { from: start.toISOString().slice(0, 10), to: today };
}

/* ------------------------------------------------------------- dashboard ---- */

export function useDashboard(range = nairobiDayRange(7)) {
  return useQuery({
    queryKey: qk.dashboard(range.from, range.to),
    queryFn: () => api.dashboard(range),
  });
}

/* -------------------------------------------------------------- catalogue --- */

export function useProducts(search = "") {
  return useQuery({
    queryKey: qk.products(search),
    queryFn: () =>
      api.products({ search: search || undefined, page_size: 100, status: "all" }),
  });
}

export function useCategories() {
  return useQuery({ queryKey: ["categories"], queryFn: () => api.categories() });
}

export function useServices() {
  return useQuery({ queryKey: qk.services(), queryFn: () => api.services() });
}

export function useLookupBarcode() {
  return useMutation({ mutationFn: (barcode: string) => api.lookupBarcode(barcode) });
}

/* ------------------------------------------------------------- inventory ---- */

export function useInventory(filter?: string) {
  return useQuery({
    queryKey: qk.inventory(filter),
    queryFn: () => api.products({ page_size: 200, status: filter || "all", sort: "stock", direction: "asc" }),
  });
}

export function useStockIn() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => api.stockIn(input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["inventory"] });
      void client.invalidateQueries({ queryKey: ["products"] });
      void client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

export function useStockOut() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => api.stockOut(input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["inventory"] });
      void client.invalidateQueries({ queryKey: ["products"] });
    },
  });
}

export function useMovements(productId?: string) {
  return useQuery({
    queryKey: ["movements", productId ?? "recent"],
    queryFn: () => api.movements({ product_id: productId, limit: 50 }),
  });
}

/* ------------------------------------------------------------------- POS ---- */

export function useHeldSales() {
  return useQuery({ queryKey: ["sales", "held"], queryFn: () => api.heldSales() });
}

export function useCheckout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CheckoutInput) =>
      api.checkout({ ...input, idempotency_key: newIdempotencyKey() }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["sales"] });
      void client.invalidateQueries({ queryKey: ["dashboard"] });
      void client.invalidateQueries({ queryKey: ["products"] });
      void client.invalidateQueries({ queryKey: ["inventory"] });
    },
  });
}

/** Alias used by detail screens; polls until the payment settles. */
export function usePaymentStatus(saleId: string | null, enabled: boolean) {
  return useSalePaymentStatus(saleId, enabled);
}

/** Poll a sale's payment status until it settles or the caller gives up. */
export function useSalePaymentStatus(saleId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["payment-status", saleId],
    queryFn: () => api.paymentStatus({ sale_id: saleId ?? undefined }),
    enabled: Boolean(saleId) && enabled,
    refetchInterval: (query) => {
      const data = query.state.data as { settled?: boolean } | undefined;
      if (data?.settled) return false;
      // Stop polling after ~4 minutes: past that the cashier should re-check
      // manually rather than hammer the Daraja status endpoint.
      if (query.state.dataUpdateCount > 48) return false;
      return 5000;
    },
  });
}

export function useInitiateMpesa() {
  return useMutation({ mutationFn: (input: { payment_id: string; phone?: string }) => api.initiatePayment(input) });
}

/* ----------------------------------------------------------------- sales ---- */

export function useSales(
  filter: { from?: string; to?: string; status?: string; page?: number; page_size?: number } = {}
) {
  return useQuery({ queryKey: qk.sales(filter), queryFn: () => api.sales(filter) });
}

export function useSale(id: string | null) {
  return useQuery({
    queryKey: qk.sale(id ?? "none"),
    queryFn: () => api.sale(id as string),
    enabled: Boolean(id),
  });
}

export function useCancelSale() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { sale_id: string; reason: string }) => api.cancelSale(input.sale_id, input.reason),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["sales"] });
      void client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

/* -------------------------------------------------------------- customers --- */

export function useCustomers(search = "") {
  return useQuery({
    queryKey: qk.customers(search),
    queryFn: () => api.customers({ search: search || undefined, page_size: 100 }),
  });
}

export function useCreateCustomer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => api.createCustomer(input),
    onSuccess: () => client.invalidateQueries({ queryKey: ["customers"] }),
  });
}

/* ------------------------------------------------------------------ jobs ---- */

export function useJobs(filter: { status?: string; assigned?: string; page?: number } = {}) {
  return useQuery({ queryKey: qk.jobs(filter), queryFn: () => api.jobs(filter) });
}

export function useJob(id: string | null) {
  return useQuery({
    queryKey: qk.job(id ?? "none"),
    queryFn: () => api.job(id as string),
    enabled: Boolean(id),
  });
}

export function useJobStatus() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { job_id: string; status: string; notes?: string }) =>
      api.updateJobStatus(input.job_id, { status: input.status, notes: input.notes }),
    onSuccess: (data) => {
      void client.invalidateQueries({ queryKey: ["jobs"] });
      void client.invalidateQueries({ queryKey: ["job", data.job.id] });
    },
  });
}

export function useAssignedJobs() {
  return useQuery({
    queryKey: ["jobs", "mine"],
    queryFn: () => api.jobs({ page_size: 50 }),
    refetchInterval: 120_000,
  });
}

export function useCreateJob() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => api.createJob(input),
    onSuccess: () => client.invalidateQueries({ queryKey: ["jobs"] }),
  });
}

/* --------------------------------------------------------- notifications ---- */

export function useNotifications(unreadOnly: boolean) {
  return useQuery({
    queryKey: qk.notifications(unreadOnly),
    queryFn: () => api.notifications({ unread_only: unreadOnly, page_size: 50 }),
    refetchInterval: 60_000,
  });
}

export function useMarkNotificationsRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { notification_ids?: string[]; mark_all?: boolean }) =>
      api.markNotificationsRead(input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useNotificationPreferences() {
  return useQuery({ queryKey: ["notification-preferences"], queryFn: () => api.notificationPreferences() });
}

export function useUpdateNotificationPreference() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => api.updateNotificationPreference(input),
    onSuccess: () => client.invalidateQueries({ queryKey: ["notification-preferences"] }),
  });
}

/* ------------------------------------------------------------- approvals ---- */

export function useExpenses(filter: { status?: string; page?: number; page_size?: number } = {}) {
  return useQuery({ queryKey: qk.expenses(filter), queryFn: () => api.expenses(filter) });
}

export function useReviewExpense() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { expense_id: string; status: string; rejection_reason?: string }) =>
      api.reviewExpense(input.expense_id, { status: input.status, rejection_reason: input.rejection_reason }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["expenses"] });
      void client.invalidateQueries({ queryKey: ["approvals"] });
      void client.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

export function useWorkstations() {
  return useQuery({ queryKey: ["workstations"], queryFn: () => api.workstations(), refetchInterval: 60_000 });
}

export function useCloseCashSession() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { session_id: string; counted_cash: number; notes?: string }) =>
      api.closeCashSession(input),
    onSuccess: () => client.invalidateQueries({ queryKey: ["cash"] }),
  });
}
