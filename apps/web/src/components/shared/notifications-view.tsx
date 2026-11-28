"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCheck,
  CircleCheck,
  Info,
  Megaphone,
  Settings2,
  ShieldAlert,
} from "lucide-react";
import { formatDateTime, NOTIFICATION_CATEGORY_LABELS, type NotificationCategory } from "@sensei/shared";
import { useMarkNotificationsRead, useNotifications } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { DataPagination } from "@/components/shared/data-pagination";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

const SEVERITY_ICON = {
  info: Info,
  success: CircleCheck,
  warning: AlertTriangle,
  critical: ShieldAlert,
} as const;

const SEVERITY_CLASS = {
  info: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  success: "bg-success/12 text-success",
  warning: "bg-warning/18 text-[oklch(0.45_0.12_70)]",
  critical: "bg-destructive/12 text-destructive",
} as const;

function deepLink(notification: { reference_type?: string | null; reference_id?: string | null; data?: unknown }): string | null {
  const type = notification.reference_type;
  const id = notification.reference_id;
  if (!type || !id) return null;
  if (type === "sale") return `/sales/${id}`;
  if (type === "service_job") return `/jobs?focus=${id}`;
  if (type === "expense") return "/expenses";
  if (type === "product") return "/inventory";
  if (type === "purchase_order") return "/purchases";
  if (type === "payment") return "/payments";
  return null;
}

export function NotificationsView() {
  const [scope, setScope] = React.useState<"all" | "unread">("all");
  const [page, setPage] = React.useState(1);

  const { data, isLoading, isError, error, refetch } = useNotifications({
    unread_only: scope === "unread" ? true : undefined,
    page,
    page_size: 30,
  });
  const markRead = useMarkNotificationsRead();

  React.useEffect(() => {
    setPage(1);
  }, [scope]);

  const unreadCount = data?.unread_count ?? 0;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Notifications"
        description="Operational alerts for the business: M-Pesa confirmations, low stock, approvals and staff changes."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href="/notifications/preferences">
                <Settings2 className="size-4" aria-hidden />
                Preferences
              </Link>
            </Button>
            <Button
              size="sm"
              disabled={unreadCount === 0 || markRead.isPending}
              onClick={() => void markRead.mutateAsync({ mark_all: true }).then(() => void refetch())}
            >
              <CheckCheck className="size-4" aria-hidden />
              Mark all read
            </Button>
          </>
        }
      >
        <div className="flex items-center gap-2">
          <Tabs value={scope} onValueChange={(value) => setScope(value as typeof scope)}>
            <TabsList className="h-8">
              <TabsTrigger value="all" className="text-xs">All</TabsTrigger>
              <TabsTrigger value="unread" className="text-xs">
                Unread
                {unreadCount > 0 ? <Badge variant="destructive" className="ml-1.5 px-1.5 text-[10px]">{unreadCount}</Badge> : null}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={5} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Notifications could not be loaded."} onRetry={() => void refetch()} />
      ) : (data?.data ?? []).length === 0 ? (
        <EmptyState
          title={scope === "unread" ? "You are all caught up" : "No notifications yet"}
          description="Alerts arrive here when sales are paid, stock runs low or an expense needs approval."
          icon={scope === "unread" ? BellOff : Bell}
        />
      ) : (
        <Card className="divide-y divide-border/70">
          {(data?.data ?? []).map((notification) => {
            const severity = (notification.severity ?? "info") as keyof typeof SEVERITY_ICON;
            const Icon = SEVERITY_ICON[severity] ?? Info;
            const href = deepLink(notification);
            const categoryLabel =
              NOTIFICATION_CATEGORY_LABELS[notification.category as NotificationCategory] ??
              String(notification.category).replace(/_/g, " ");

            const body = (
              <div className={cn("flex gap-3 px-4 py-3.5 transition-colors", !notification.is_read && "bg-primary/[0.035]")}>
                <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-full", SEVERITY_CLASS[severity] ?? SEVERITY_CLASS.info)}>
                  <Icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className={cn("text-sm", notification.is_read ? "font-medium" : "font-semibold")}>{notification.title}</p>
                    {!notification.is_read ? <span className="size-1.5 rounded-full bg-primary" aria-label="Unread" /> : null}
                  </div>
                  <p className="text-sm text-muted-foreground">{notification.body}</p>
                  <p className="flex items-center gap-1.5 pt-0.5 text-[11px] text-muted-foreground">
                    <span className="capitalize">{categoryLabel}</span>
                    <span>·</span>
                    <span>{formatDateTime(notification.created_at)}</span>
                  </p>
                </div>
                {!notification.is_read ? (
                  <button
                    type="button"
                    className="self-start rounded p-1 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => void markRead.mutateAsync({ notification_ids: [notification.id] })}
                    aria-label="Mark as read"
                  >
                    <CheckCheck className="size-3.5" aria-hidden />
                  </button>
                ) : null}
              </div>
            );

            return href ? (
              <Link
                key={notification.id}
                href={href}
                className="block hover:bg-accent/40"
                onClick={() => {
                  if (!notification.is_read) void markRead.mutateAsync({ notification_ids: [notification.id] });
                }}
              >
                {body}
              </Link>
            ) : (
              <div key={notification.id}>{body}</div>
            );
          })}
          <div className="px-4">
            <DataPagination page={page} pageSize={30} total={data?.pagination.total ?? 0} onPageChange={setPage} />
          </div>
        </Card>
      )}

      <div className="mt-4 flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
        <Megaphone className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <p>
          Notifications are delivered from a durable outbox: each event is recorded once, retried if delivery fails and
          never duplicated. Push alerts also reach the Android app on the owner&apos;s devices.
        </p>
      </div>
    </div>
  );
}
