/**
 * Permission catalogue shared by the API (authorisation) and the UI (hidden
 * actions). The database remains the final authority; these checks decide what
 * we bother rendering.
 */
import type { AppRole } from "@sensei/shared";

export const PERMISSIONS = [
  "pos.sell",
  "sales.read",
  "sales.read.own",
  "sales.refund",
  "sales.cancel",
  "inventory.read",
  "inventory.write",
  "catalogue.read",
  "catalogue.write",
  "customers.read",
  "customers.write",
  "suppliers.read",
  "suppliers.write",
  "purchases.read",
  "purchases.write",
  "services.read",
  "services.write",
  "jobs.read",
  "jobs.read.own",
  "jobs.write",
  "jobs.update.own",
  "expenses.read",
  "expenses.write",
  "expenses.approve",
  "employees.read",
  "employees.write",
  "assets.read",
  "assets.write",
  "reports.read",
  "reports.export",
  "payments.reconcile",
  "cash.read",
  "cash.manage",
  "workstations.read",
  "workstations.manage",
  "users.read",
  "users.manage",
  "roles.manage",
  "audit.read",
  "settings.read",
  "settings.write",
  "notifications.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL: Permission[] = [...PERMISSIONS];

const CASHIER: Permission[] = [
  "pos.sell",
  "sales.read.own",
  "sales.read",
  "customers.read",
  "customers.write",
  "catalogue.read",
  "inventory.read",
  "services.read",
  "jobs.read",
  "jobs.write",
  "workstations.read",
  "workstations.manage",
  "cash.read",
  "settings.read",
];

const MANAGER: Permission[] = [
  ...CASHIER,
  "sales.refund",
  "sales.cancel",
  "inventory.write",
  "catalogue.write",
  "suppliers.read",
  "suppliers.write",
  "purchases.read",
  "purchases.write",
  "services.write",
  "jobs.read.own",
  "expenses.read",
  "expenses.write",
  "expenses.approve",
  "employees.read",
  "employees.write",
  "assets.read",
  "assets.write",
  "reports.read",
  "reports.export",
  "payments.reconcile",
  "cash.manage",
  "settings.write",
];

const ADMIN: Permission[] = [
  ...MANAGER,
  "users.read",
  "users.manage",
  "audit.read",
  "notifications.manage",
  "reports.export",
];

const EMPLOYEE: Permission[] = ["jobs.read.own", "jobs.update.own", "catalogue.read", "services.read", "settings.read"];

export const ROLE_PERMISSIONS: Record<AppRole, Permission[]> = {
  owner: ALL,
  admin: Array.from(new Set(ADMIN)),
  manager: Array.from(new Set(MANAGER)),
  cashier: Array.from(new Set(CASHIER)),
  employee: Array.from(new Set(EMPLOYEE)),
};

export function permissionsForRole(role: AppRole | null | undefined): Permission[] {
  if (!role) return [];
  return ROLE_PERMISSIONS[role] ?? [];
}

export function roleHasPermission(role: AppRole | null | undefined, permission: Permission): boolean {
  return permissionsForRole(role).includes(permission);
}
