/** Central TanStack Query keys so cache invalidation is never guesswork. */
export const queryKeys = {
  session: ["session"] as const,
  me: ["me"] as const,
  settings: ["settings"] as const,

  dashboard: (preset: string, from?: string, to?: string) => ["dashboard", preset, from ?? "", to ?? ""] as const,

  products: (filters: Record<string, string | number | boolean | undefined>) => ["products", filters] as const,
  product: (id: string) => ["product", id] as const,
  categories: ["categories"] as const,
  units: ["units"] as const,
  inventoryMovements: (filters: Record<string, string | number | boolean | undefined>) => ["inventory", "movements", filters] as const,

  sales: (filters: Record<string, string | number | boolean | undefined>) => ["sales", filters] as const,
  sale: (id: string) => ["sale", id] as const,
  payments: (filters: Record<string, string | number | boolean | undefined>) => ["payments", filters] as const,

  customers: (filters: Record<string, string | number | boolean | undefined>) => ["customers", filters] as const,
  customer: (id: string) => ["customer", id] as const,

  suppliers: ["suppliers"] as const,
  purchases: (filters: Record<string, string | number | boolean | undefined>) => ["purchases", filters] as const,

  services: ["services"] as const,
  jobs: (filters: Record<string, string | number | boolean | undefined>) => ["jobs", filters] as const,
  job: (id: string) => ["job", id] as const,

  expenses: (filters: Record<string, string | number | boolean | undefined>) => ["expenses", filters] as const,
  expenseCategories: ["expense-categories"] as const,

  employees: ["employees"] as const,
  assets: (filters: Record<string, string | number | boolean | undefined>) => ["assets", filters] as const,

  users: ["users"] as const,
  auditLogs: (filters: Record<string, string | number | boolean | undefined>) => ["audit-logs", filters] as const,

  cash: (filters: Record<string, string | number | boolean | undefined>) => ["cash", filters] as const,
  workstations: ["workstations"] as const,

  notifications: (filters: Record<string, string | number | boolean | undefined>) => ["notifications", filters] as const,
  notificationPreferences: ["notification-preferences"] as const,

  reports: (filters: Record<string, string | number | boolean | undefined>) => ["reports", filters] as const,
} as const;
