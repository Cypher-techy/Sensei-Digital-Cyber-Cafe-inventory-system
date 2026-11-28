"use client";

import * as React from "react";
import Link from "next/link";
import {
  Banknote,
  BarChart3,
  CreditCard,
  Package,
  Printer,
  Receipt,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatDate, formatMoney, formatMoneyCompact, formatNumber } from "@sensei/shared";
import { useDashboard } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { EmptyState, ErrorState, LoadingState, PermissionDenied } from "@/components/shared/states";
import { SaleStatusBadge } from "@/components/shared/status-badge";
import { Money } from "@/components/shared/money";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";

const PRESETS = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last_7_days", label: "7 days" },
  { value: "last_30_days", label: "30 days" },
  { value: "this_month", label: "This month" },
] as const;

const METHOD_COLOURS = ["#0f766e", "#0ea5e9", "#8b5cf6", "#f59e0b", "#64748b"];

function ChartTooltip({
  active,
  payload,
  label,
  money,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number | string; color?: string }>;
  label?: string | number;
  money?: boolean;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg">
      {label !== undefined ? <p className="mb-1 font-medium text-popover-foreground">{label}</p> : null}
      {payload.map((entry, index) => (
        <p key={index} className="flex items-center gap-1.5 text-muted-foreground">
          <span className="size-2 rounded-full" style={{ background: entry.color }} aria-hidden />
          {entry.name}:{" "}
          <span className="font-medium tabular-nums text-foreground">
            {money ? formatMoney(Number(entry.value ?? 0)) : formatNumber(Number(entry.value ?? 0))}
          </span>
        </p>
      ))}
    </div>
  );
}

export function DashboardView() {
  const { session, can } = useSession();
  const [preset, setPreset] = React.useState<(typeof PRESETS)[number]["value"]>("last_30_days");
  const { data, isLoading, isError, error, refetch, isFetching } = useDashboard(preset);

  const metrics = data?.metrics;

  const trend = React.useMemo(
    () =>
      (data?.trend ?? []).map((point) => ({
        date: formatDate(point.sale_date ?? point.day ?? ""),
        rawDate: point.sale_date ?? point.day ?? "",
        sales: Number(point.sales_total ?? 0),
        transactions: Number(point.sale_count ?? point.transaction_count ?? 0),
      })),
    [data?.trend]
  );

  const methods = React.useMemo(
    () =>
      (data?.payment_methods ?? []).map((row) => ({
        name: String(row.method ?? "").replace(/_/g, " "),
        value: Number(row.total_amount ?? 0),
        count: Number(row.payment_count ?? 0),
      })),
    [data?.payment_methods]
  );

  const inventoryRows = data?.inventory_status ?? [];

  if (!can("sales.read") && !can("jobs.read.own")) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Dashboard" description="Your work at a glance" />
        <PermissionDenied message="The dashboard is available to the sales, management and administration team." />
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="mx-auto max-w-7xl space-y-5">
        <PageHeader title="Dashboard" description="Loading live business figures…" />
        <LoadingState rows={4} />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Dashboard" />
        <ErrorState
          message={error instanceof Error ? error.message : "The dashboard could not be loaded."}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  if (data?.restricted) {
    return (
      <div className="mx-auto max-w-4xl space-y-5">
        <PageHeader
          title={`Karibu, ${session?.profile.full_name.split(" ")[0] ?? "team"}`}
          description="Your access covers the jobs queue and shop floor."
          actions={
            <Button asChild>
              <Link href="/jobs">
                <Printer className="size-4" aria-hidden />
                Open jobs queue
              </Link>
            </Button>
          }
        />
        <PermissionDenied message="Financial figures are restricted to management. You can still manage print jobs and view the catalogue." />
      </div>
    );
  }

  const netProfit = Number(metrics?.net_profit ?? 0);
  const grossProfit = Number(metrics?.gross_profit ?? 0);
  const totalSales = Number(metrics?.total_sales ?? 0);

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <PageHeader
        title={`Karibu, ${session?.profile.full_name.split(" ")[0] ?? "team"}`}
        description={`Business performance for ${data?.range.from ?? ""} to ${data?.range.to ?? ""} · all figures from completed transactions only.`}
        actions={
          <>
            <Tabs value={preset} onValueChange={(value) => setPreset(value as typeof preset)}>
              <TabsList className="h-9">
                {PRESETS.map((option) => (
                  <TabsTrigger key={option.value} value={option.value} className="px-2.5 text-xs">
                    {option.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <Button asChild size="sm" variant="outline">
              <Link href="/reports">
                <BarChart3 className="size-4" aria-hidden />
                Reports
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/pos">
                <ShoppingCart className="size-4" aria-hidden />
                New sale
              </Link>
            </Button>
          </>
        }
      />

      {isFetching ? <p className="text-xs text-muted-foreground">Refreshing…</p> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Net sales"
          value={formatMoney(totalSales)}
          hint={`${formatNumber(Number(metrics?.sales_count ?? 0))} completed sales`}
          icon={Receipt}
        />
        <StatCard
          label="Gross profit"
          value={formatMoney(grossProfit)}
          hint={`COGS ${formatMoney(Number(metrics?.cost_of_goods ?? 0))}`}
          icon={TrendingUp}
          tone="success"
        />
        <StatCard
          label="Net profit"
          value={formatMoney(netProfit)}
          hint={`Expenses ${formatMoney(Number(metrics?.operating_expenses ?? 0))}`}
          icon={Wallet}
          tone={netProfit >= 0 ? "success" : "destructive"}
        />
        <StatCard
          label="Average sale"
          value={formatMoney(Number(metrics?.sales_count ?? 0) > 0 ? Number(metrics?.total_sales ?? 0) / Number(metrics?.sales_count) : 0)}
          hint={`${formatNumber(Number(metrics?.active_customers ?? 0))} active customers`}
          icon={Users}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="M-Pesa received" value={formatMoney(Number(metrics?.mpesa_confirmed ?? 0))} icon={CreditCard} />
        <StatCard label="Cash received" value={formatMoney(Number(metrics?.cash_received ?? 0))} icon={Banknote} />
        <StatCard
          label="Credit outstanding"
          value={formatMoney(Number(metrics?.customer_credit_outstanding ?? 0))}
          icon={Users}
          tone="warning"
        />
        <StatCard
          label="Refunds"
          value={formatMoney(Number(metrics?.total_refunds ?? 0))}
          icon={TrendingDown}
          tone="destructive"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Sales trend</CardTitle>
            <CardDescription className="text-xs">Completed sales per day in the selected period.</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            {trend.length === 0 ? (
              <EmptyState
                title="No sales in this period"
                description="Once you complete a sale at the counter it will appear here."
                action={
                  <Button asChild size="sm">
                    <Link href="/pos">Open the POS</Link>
                  </Button>
                }
                className="border-0 py-8"
              />
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                    <defs>
                      <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--color-brand-500)" stopOpacity={0.35} />
                        <stop offset="100%" stopColor="var(--color-brand-500)" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={24} />
                    <YAxis
                      tick={{ fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      width={62}
                      tickFormatter={(value: number) => formatMoneyCompact(value)}
                    />
                    <Tooltip content={<ChartTooltip money />} />
                    <Area
                      type="monotone"
                      dataKey="sales"
                      name="Sales"
                      stroke="var(--color-brand-500)"
                      strokeWidth={2}
                      fill="url(#salesFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Payment mix</CardTitle>
            <CardDescription className="text-xs">Confirmed payments only.</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            {methods.length === 0 ? (
              <EmptyState title="No payments yet" className="border-0 py-8" icon={CreditCard} />
            ) : (
              <>
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={methods} dataKey="value" nameKey="name" innerRadius={44} outerRadius={68} paddingAngle={2}>
                        {methods.map((entry, index) => (
                          <Cell key={entry.name} fill={METHOD_COLOURS[index % METHOD_COLOURS.length]} />
                        ))}
                      </Pie>
                      <Tooltip content={<ChartTooltip money />} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <ul className="space-y-1.5">
                  {methods.map((entry, index) => (
                    <li key={entry.name} className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex min-w-0 items-center gap-1.5 capitalize">
                        <span
                          className="size-2 shrink-0 rounded-full"
                          style={{ background: METHOD_COLOURS[index % METHOD_COLOURS.length] }}
                          aria-hidden
                        />
                        <span className="truncate">{entry.name}</span>
                      </span>
                      <Money value={entry.value} className="font-medium" />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Top products</CardTitle>
            <CardDescription className="text-xs">By revenue in the selected period.</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            {(data?.top_products ?? []).length === 0 ? (
              <EmptyState title="No product sales yet" className="border-0 py-8" icon={Package} />
            ) : (
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={(data?.top_products ?? []).slice(0, 6).map((row) => ({
                      name: String(row.product_name ?? row.name ?? "Item"),
                      revenue: Number(row.revenue ?? 0),
                    }))}
                    layout="vertical"
                    margin={{ top: 0, right: 12, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" horizontal={false} />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(value: number) => formatMoneyCompact(value)}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={110}
                      tick={{ fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip content={<ChartTooltip money />} />
                    <Bar dataKey="revenue" name="Revenue" fill="var(--color-brand-500)" radius={[0, 4, 4, 0]} barSize={14} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Service revenue</CardTitle>
            <CardDescription className="text-xs">Printing, internet and cyber services.</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            {(data?.top_services ?? []).length === 0 ? (
              <EmptyState title="No services billed yet" className="border-0 py-8" icon={Printer} />
            ) : (
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={(data?.top_services ?? []).slice(0, 7).map((row) => ({
                      name: String(row.service_name ?? "Service"),
                      revenue: Number(row.revenue ?? 0),
                      jobs: Number(row.job_count ?? row.units_sold ?? 0),
                    }))}
                    margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} interval={0} angle={-12} height={40} />
                    <YAxis
                      tick={{ fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      width={58}
                      tickFormatter={(value: number) => formatMoneyCompact(value)}
                    />
                    <Tooltip content={<ChartTooltip money />} />
                    <Line type="monotone" dataKey="revenue" name="Revenue" stroke="var(--color-brand-600)" strokeWidth={2} dot={{ r: 2.5 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between pb-2">
            <div>
              <CardTitle className="text-sm">Recent sales</CardTitle>
              <CardDescription className="text-xs">Latest activity at the counter.</CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link href="/sales">View all</Link>
            </Button>
          </CardHeader>
          <CardContent className="pt-0">
            {(data?.recent_sales ?? []).length === 0 ? (
              <EmptyState title="No sales yet" className="border-0 py-8" icon={Receipt} />
            ) : (
              <ul className="divide-y divide-border/70">
                {(data?.recent_sales ?? []).map((sale) => {
                  const row = sale as {
                    id: string;
                    sale_number: string;
                    status: string;
                    total: string | number;
                    created_at: string;
                    customer?: { full_name: string } | null;
                    cashier?: { full_name: string } | null;
                  };
                  return (
                    <li key={row.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <Link href={`/sales/${row.id}`} className="truncate text-sm font-medium hover:underline">
                          {row.sale_number}
                        </Link>
                        <p className="truncate text-xs text-muted-foreground">
                          {row.customer?.full_name ?? "Walk-in"} · {row.cashier?.full_name ?? "Counter"} ·{" "}
                          {new Date(row.created_at).toLocaleTimeString("en-KE", {
                            timeZone: "Africa/Nairobi",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <SaleStatusBadge status={row.status} />
                        <Money value={row.total} className="text-sm font-semibold" />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <div>
              <CardTitle className="text-sm">Stock health</CardTitle>
              <CardDescription className="text-xs">Live inventory valuation.</CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link href="/inventory">Open</Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-2 pt-0">
            {inventoryRows.length === 0 ? (
              <EmptyState title="No stock records" className="border-0 py-6" icon={Package} />
            ) : (
              inventoryRows.map((row) => (
                <div key={row.status} className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium capitalize">{String(row.status).replace(/_/g, " ")}</p>
                    <p className="text-[11px] text-muted-foreground">{formatNumber(Number(row.product_count ?? 0))} products</p>
                  </div>
                  <Badge variant={row.status === "out_of_stock" ? "destructive" : row.status === "low_stock" ? "warning" : "success"}>
                    {formatMoney(Number(row.retail_value ?? 0))}
                  </Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
