"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Banknote,
  BarChart3,
  Bell,
  ChevronLeft,
  ClipboardList,
  CreditCard,
  HardDrive,
  History,
  IdCard,
  LayoutDashboard,
  Monitor,
  Package,
  Printer,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  Wifi,
  type LucideIcon,
} from "lucide-react";
import type { AppRole } from "@sensei/shared";
import { cn } from "@/lib/utils";
import type { Permission } from "@/lib/auth/permissions";
import { useSession } from "@/components/providers/session-provider";
import { TopBar } from "@/components/layout/top-bar";

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  permission?: Permission;
  roles?: AppRole[];
  badge?: "notifications";
}

interface NavSection {
  label: string;
  items: NavItem[];
}

export const NAVIGATION: NavSection[] = [
  {
    label: "Overview",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
      { label: "POS", href: "/pos", icon: ShoppingCart, permission: "pos.sell" },
      { label: "Jobs queue", href: "/jobs", icon: Printer, permission: "jobs.read" },
      { label: "Notifications", href: "/notifications", icon: Bell, badge: "notifications" },
    ],
  },
  {
    label: "Shop floor",
    items: [
      { label: "Products", href: "/products", icon: Package, permission: "catalogue.read" },
      { label: "Inventory", href: "/inventory", icon: ClipboardList, permission: "inventory.read" },
      { label: "Services", href: "/services", icon: Printer, permission: "services.read" },
      { label: "Workstations", href: "/workstations", icon: Monitor, permission: "workstations.read" },
      { label: "Sales", href: "/sales", icon: Receipt, permission: "sales.read" },
    ],
  },
  {
    label: "Business",
    items: [
      { label: "Customers", href: "/customers", icon: Users, permission: "customers.read" },
      { label: "Suppliers", href: "/suppliers", icon: Truck, permission: "suppliers.read" },
      { label: "Purchases", href: "/purchases", icon: ClipboardList, permission: "purchases.read" },
      { label: "Expenses", href: "/expenses", icon: Wallet, permission: "expenses.read" },
      { label: "Employees", href: "/employees", icon: IdCard, permission: "employees.read" },
      { label: "Equipment", href: "/assets", icon: HardDrive, permission: "assets.read" },
    ],
  },
  {
    label: "Finance",
    items: [
      { label: "Payments", href: "/payments", icon: CreditCard, permission: "payments.reconcile" },
      { label: "Cash drawer", href: "/cash", icon: Banknote, permission: "cash.read" },
      { label: "Reports", href: "/reports", icon: BarChart3, permission: "reports.read" },
    ],
  },
  {
    label: "Administration",
    items: [
      { label: "Users & roles", href: "/users", icon: ShieldCheck, permission: "users.read" },
      { label: "Audit trail", href: "/audit", icon: History, permission: "audit.read" },
      { label: "Settings", href: "/settings", icon: Settings, permission: "settings.write" },
      { label: "My account", href: "/account", icon: IdCard },
    ],
  },
];

export interface ShellUser {
  id: string;
  fullName: string;
  email: string | null;
  role: AppRole;
  roleLabel: string;
  avatarUrl: string | null;
}

export function AppShell({
  children,
  user,
  permissions,
}: {
  children: React.ReactNode;
  user: ShellUser;
  permissions: Permission[];
}) {
  const pathname = usePathname();
  const { session } = useSession();
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);

  // POS is a full-bleed screen: it manages its own layout.
  const isPos = pathname.startsWith("/pos");
  const unread = session?.notification_counts.unread ?? 0;

  const allowed = React.useCallback(
    (item: NavItem) => {
      if (!item.permission) return true;
      return permissions.includes(item.permission);
    },
    [permissions]
  );

  React.useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const nav = (
    <nav className={cn("flex h-full flex-col", collapsed ? "w-[68px]" : "w-64")} aria-label="Main navigation">
      <div className="flex h-16 items-center gap-2.5 px-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-500/15 text-brand-200 ring-1 ring-brand-400/25">
          <Wifi className="size-5" aria-hidden />
        </span>
        {!collapsed ? (
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-semibold text-sidebar-foreground">Sensei Digital</p>
            <p className="truncate text-xs text-sidebar-muted">Cyber Cafe · Nairobi</p>
          </div>
        ) : null}
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-2.5 pb-4">
        {NAVIGATION.map((section) => {
          const items = section.items.filter(allowed);
          if (items.length === 0) return null;

          return (
            <div key={section.label} className="space-y-1">
              {!collapsed ? (
                <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-sidebar-muted/70">
                  {section.label}
                </p>
              ) : null}
              {items.map((item) => {
                const active =
                  pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));
                const Icon = item.icon;
                const showBadge = item.badge === "notifications" && unread > 0;

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    title={collapsed ? item.label : undefined}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors",
                      active
                        ? "bg-sidebar-accent font-medium text-white"
                        : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-white",
                      collapsed && "justify-center px-0"
                    )}
                  >
                    <Icon className={cn("size-4 shrink-0", active ? "text-brand-200" : "text-sidebar-muted")} aria-hidden />
                    {!collapsed ? <span className="truncate">{item.label}</span> : null}
                    {showBadge && !collapsed ? (
                      <span className="ml-auto grid min-w-5 place-items-center rounded-full bg-brand-400 px-1.5 text-[10px] font-semibold text-brand-900">
                        {unread > 99 ? "99+" : unread}
                      </span>
                    ) : null}
                    {showBadge && collapsed ? (
                      <span className="absolute right-2 top-1.5 size-2 rounded-full bg-brand-300" aria-hidden />
                    ) : null}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="border-t border-sidebar-border p-2.5">
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-xs text-sidebar-muted transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <ChevronLeft className={cn("size-4 transition-transform", collapsed && "rotate-180")} aria-hidden />
          {!collapsed ? <span>Collapse</span> : null}
        </button>
      </div>
    </nav>
  );

  return (
    <div className="flex min-h-dvh bg-background">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh shrink-0 bg-sidebar lg:block">{nav}</aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative h-full bg-sidebar shadow-2xl">{nav}</div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar user={user} onOpenNav={() => setMobileOpen(true)} />
        <main className={cn("flex-1", isPos ? "p-0" : "px-4 pb-10 pt-5 sm:px-6 lg:px-8")}>{children}</main>
      </div>
    </div>
  );
}
