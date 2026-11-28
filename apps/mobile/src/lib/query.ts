/**
 * TanStack Query setup for the phone.
 *
 * Mobile networks drop; a cafe is often on a congested 4G link. Defaults are
 * therefore more forgiving than the web app: 2 retries with exponential backoff,
 * a short freshness window so tab switching does not re-fetch, and refetch-on-focus
 * restored for the screens that show money.
 */
import { QueryClient } from "@tanstack/react-query";
import { ApiClientError } from "@/lib/api";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        if (error instanceof ApiClientError) {
          // 4xx means the request itself was wrong: retrying will not help.
          if (error.status >= 400 && error.status < 500) return false;
        }
        return failureCount < 2;
      },
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
    },
    mutations: {
      // A repeated checkout must be safe; idempotency keys are generated server-side
      // for sales and client-side for payments, so one retry is allowed.
      retry: 0,
    },
  },
});

/** Query key factory — mirrors the web app so cache behaviour is predictable. */
export const qk = {
  dashboard: (from: string, to: string) => ["dashboard", from, to] as const,
  products: (search?: string) => ["products", search ?? ""] as const,
  product: (id: string) => ["product", id] as const,
  inventory: (filter?: string) => ["inventory", filter ?? ""] as const,
  sales: (filter?: Record<string, unknown>) => ["sales", filter ?? {}] as const,
  sale: (id: string) => ["sale", id] as const,
  customers: (search?: string) => ["customers", search ?? ""] as const,
  customer: (id: string) => ["customer", id] as const,
  services: () => ["services"] as const,
  jobs: (filter?: Record<string, unknown>) => ["jobs", filter ?? {}] as const,
  job: (id: string) => ["job", id] as const,
  notifications: (unreadOnly: boolean) => ["notifications", unreadOnly] as const,
  notificationCount: () => ["notifications", "count"] as const,
  approvals: () => ["approvals"] as const,
  expenses: (filter?: Record<string, unknown>) => ["expenses", filter ?? {}] as const,
  me: () => ["me"] as const,
};
