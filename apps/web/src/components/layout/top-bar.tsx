"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  ChevronDown,
  Clock,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  UserRound,
  Settings,
} from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/query-keys";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ShellUser } from "@/components/layout/app-shell";
import { useSession } from "@/components/providers/session-provider";

const TITLES: Array<{ prefix: string; title: string; subtitle?: string }> = [
  { prefix: "/dashboard", title: "Dashboard", subtitle: "Live business performance" },
  { prefix: "/pos", title: "Point of sale" },
  { prefix: "/sales", title: "Sales", subtitle: "Every completed and held bill" },
  { prefix: "/products", title: "Products", subtitle: "Catalogue, barcodes and pricing" },
  { prefix: "/inventory", title: "Inventory", subtitle: "Stock ledger and adjustments" },
  { prefix: "/services", title: "Services", subtitle: "Cyber cafe service catalogue" },
  { prefix: "/jobs", title: "Jobs queue", subtitle: "Printing and cyber work" },
  { prefix: "/workstations", title: "Workstations", subtitle: "Internet sessions" },
  { prefix: "/customers", title: "Customers", subtitle: "Accounts and credit" },
  { prefix: "/suppliers", title: "Suppliers" },
  { prefix: "/purchases", title: "Purchases", subtitle: "Orders, goods received and bills" },
  { prefix: "/expenses", title: "Expenses" },
  { prefix: "/employees", title: "Employees" },
  { prefix: "/assets", title: "Equipment" },
  { prefix: "/payments", title: "Payments", subtitle: "M-Pesa, cash, card and bank" },
  { prefix: "/cash", title: "Cash drawer", subtitle: "Sessions and reconciliation" },
  { prefix: "/reports", title: "Reports", subtitle: "PDF and Excel exports" },
  { prefix: "/users", title: "Users & roles" },
  { prefix: "/audit", title: "Audit trail" },
  { prefix: "/settings", title: "Business settings" },
  { prefix: "/notifications", title: "Notifications" },
  { prefix: "/account", title: "My account" },
];

function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "SD"
  );
}

export function TopBar({ user, onOpenNav }: { user: ShellUser; onOpenNav: () => void; onToggleNav?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { session } = useSession();
  const [signingOut, setSigningOut] = React.useState(false);
  const [now, setNow] = React.useState<string>("");

  React.useEffect(() => {
    const render = () =>
      setNow(
        new Intl.DateTimeFormat("en-KE", {
          timeZone: "Africa/Nairobi",
          weekday: "short",
          day: "2-digit",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(new Date())
      );
    render();
    const timer = window.setInterval(render, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const meta = TITLES.find((entry) => pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`)) ?? {
    title: "Sensei Digital Cyber Cafe",
  };

  const { data: inbox } = useQuery({
    queryKey: queryKeys.notifications({ scope: "unread-count" }),
    queryFn: () => apiFetch<{ unread_count: number }>("/notifications?page_size=1"),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  const unreadCount = inbox?.unread_count ?? session?.notification_counts.unread ?? 0;

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await getBrowserSupabase().auth.signOut();
      queryClient.clear();
      router.replace("/login");
      router.refresh();
    } catch {
      setSigningOut(false);
    }
  }

  const businessName = session?.business?.name ?? "Sensei Digital Cyber Cafe";

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-2.5 border-b border-border bg-background/85 px-3 backdrop-blur sm:gap-3 sm:px-6 lg:px-8">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onOpenNav} aria-label="Open navigation">
        <Menu className="size-5" aria-hidden />
      </Button>

      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold sm:text-base">{meta.title}</h2>
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="hidden truncate sm:inline">{businessName}</span>
          <span className="hidden sm:inline">·</span>
          <Clock className="size-3" aria-hidden />
          <span className="truncate tabular-nums">{now}</span>
        </div>
      </div>

      <Button variant="ghost" size="icon" aria-label="Search products" asChild className="hidden sm:inline-flex">
        <Link href="/products">
          <Search className="size-[18px]" aria-hidden />
        </Link>
      </Button>

      <Button variant="ghost" size="icon" aria-label="Refresh data" onClick={() => {
        void queryClient.invalidateQueries();
        router.refresh();
      }}>
        <RefreshCw className="size-[18px]" aria-hidden />
      </Button>

      <Link
        href="/notifications"
        className="relative inline-flex size-9 items-center justify-center rounded-md transition-colors hover:bg-accent"
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
      >
        <Bell className="size-[18px]" aria-hidden />
        {unreadCount > 0 ? (
          <span className="absolute right-0 top-0 grid min-w-[17px] place-items-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-[17px] text-destructive-foreground">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        ) : null}
      </Link>

      <Button asChild size="sm" className="hidden sm:inline-flex">
        <Link href="/pos">
          <Plus className="size-4" aria-hidden />
          New sale
        </Link>
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="flex items-center gap-2 rounded-full border border-border/70 py-1 pl-1 pr-1.5 transition-colors hover:bg-accent">
            <Avatar className="size-7">
              {user.avatarUrl ? <AvatarImage src={user.avatarUrl} alt="" /> : null}
              <AvatarFallback className="bg-brand-600 text-[11px] text-white">{initialsOf(user.fullName)}</AvatarFallback>
            </Avatar>
            <span className="hidden max-w-28 truncate text-xs font-medium lg:inline">{user.fullName}</span>
            <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
          </button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="space-y-1">
            <p className="truncate text-sm font-medium">{user.fullName}</p>
            <p className="truncate text-xs font-normal text-muted-foreground">{user.email ?? "No email on file"}</p>
            <Badge variant={user.role === "owner" ? "default" : "secondary"} className="mt-1 capitalize">
              <ShieldCheck className="mr-1 size-3" aria-hidden />
              {user.roleLabel}
            </Badge>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/account">
              <UserRound className="mr-2 size-4" aria-hidden />
              My account
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/notifications/preferences">
              <Bell className="mr-2 size-4" aria-hidden />
              Notification preferences
            </Link>
          </DropdownMenuItem>
          {user.role === "owner" ? (
            <DropdownMenuItem asChild>
              <Link href="/settings">
                <Settings className="mr-2 size-4" aria-hidden />
                Business settings
              </Link>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              void handleSignOut();
            }}
            disabled={signingOut}
            className={cn("text-destructive focus:text-destructive")}
          >
            <LogOut className="mr-2 size-4" aria-hidden />
            {signingOut ? "Signing out…" : "Sign out"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
