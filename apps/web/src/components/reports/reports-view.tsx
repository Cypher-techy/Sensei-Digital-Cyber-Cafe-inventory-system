"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, Download, FileSpreadsheet, FileText, Loader2, Table2 } from "lucide-react";
import { toast } from "sonner";
import { apiFetch, downloadReport, ApiClientError } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/query-keys";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

interface ReportColumn {
  key: string;
  label: string;
  type: "text" | "money" | "number" | "quantity" | "date" | "datetime" | "percent";
}

interface ReportPayload {
  title: string;
  from: string;
  to: string;
  columns: ReportColumn[];
  rows: Array<Record<string, unknown>>;
  totals: Array<{ label: string; key: string; type: string }>;
}

const REPORTS = [
  { value: "sales", label: "Sales summary", hint: "Daily sales, discounts, refunds and profit" },
  { value: "payments", label: "Payment methods", hint: "Cash, M-Pesa, card and bank split" },
  { value: "products", label: "Product performance", hint: "Units sold, revenue and margin" },
  { value: "services", label: "Service performance", hint: "Printing and cyber service revenue" },
  { value: "employees", label: "Employee performance", hint: "Sales handled and jobs completed" },
  { value: "expenses", label: "Expense breakdown", hint: "Spend by category" },
  { value: "inventory", label: "Inventory status", hint: "Stock value and low stock counts" },
  { value: "cash", label: "Cash reconciliation", hint: "Drawer variance by session" },
  { value: "mpesa", label: "M-Pesa reconciliation", hint: "STK attempts and receipts" },
  { value: "customers", label: "Customer balances", hint: "Outstanding credit and lifetime value" },
  { value: "suppliers", label: "Supplier balances", hint: "What you owe each supplier" },
  { value: "profit", label: "Profit", hint: "Net sales against cost of goods" },
];

const PRESETS = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last_7_days", label: "Last 7 days" },
  { value: "last_30_days", label: "Last 30 days" },
  { value: "this_month", label: "This month" },
  { value: "previous_month", label: "Previous month" },
  { value: "custom", label: "Custom range" },
];

function formatCell(value: unknown, type: ReportColumn["type"]): string {
  if (value === null || value === undefined || value === "") return "—";
  switch (type) {
    case "money":
      return new Intl.NumberFormat("en-KE", { style: "currency", currency: "KES", maximumFractionDigits: 2 }).format(Number(value));
    case "percent":
      return `${Number(value).toFixed(1)}%`;
    case "quantity":
    case "number":
      return new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 }).format(Number(value));
    case "date":
    case "datetime":
      return new Date(String(value)).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" });
    default:
      return String(value).replace(/_/g, " ");
  }
}

export function ReportsView() {
  const { can } = useSession();
  const [report, setReport] = React.useState("sales");
  const [preset, setPreset] = React.useState("last_30_days");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [downloading, setDownloading] = React.useState<"pdf" | "excel" | null>(null);

  const params: Record<string, string> = { report, preset };
  if (preset === "custom") {
    if (from) params.from = from;
    if (to) params.to = to;
  }

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: queryKeys.reports(params),
    queryFn: () => apiFetch<{ report: ReportPayload; range: { from: string; to: string } }>(
      `/reports?${new URLSearchParams(params).toString()}`
    ),
    enabled: preset !== "custom" || (Boolean(from) && Boolean(to)),
  });

  async function download(format: "pdf" | "excel") {
    setDownloading(format);
    try {
      await downloadReport({ ...params, format });
      toast.success(`${data?.report.title ?? "Report"} exported as ${format === "pdf" ? "PDF" : "Excel"}`);
    } catch (downloadError) {
      toast.error(downloadError instanceof ApiClientError ? downloadError.message : "The export could not be generated");
    } finally {
      setDownloading(null);
    }
  }

  const payload = data?.report;

  const totals = React.useMemo(() => {
    if (!payload) return [];
    return payload.totals.map((total) => {
      const sum = payload.rows.reduce((acc, row) => acc + (Number(row[total.key]) || 0), 0);
      return { label: total.label, value: Math.round(sum * 100) / 100, type: total.type };
    });
  }, [payload]);

  if (!can("reports.read")) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Reports" />
        <EmptyState title="Reports are restricted" description="Ask the owner to grant you reporting access." icon={BarChart3} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Reports"
        description="Every figure is computed from recorded transactions in PostgreSQL and can be exported for the accountant."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void download("excel")} disabled={downloading !== null || !payload}>
              {downloading === "excel" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileSpreadsheet className="size-4" aria-hidden />}
              Excel
            </Button>
            <Button variant="outline" size="sm" onClick={() => void download("pdf")} disabled={downloading !== null || !payload}>
              {downloading === "pdf" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileText className="size-4" aria-hidden />}
              PDF
            </Button>
          </>
        }
      >
        <Card className="grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Report</Label>
            <Select value={report} onValueChange={setReport}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {REPORTS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Period</Label>
            <Select value={preset} onValueChange={setPreset}>
              <SelectTrigger className="h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRESETS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {preset === "custom" ? (
            <>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="report-from">From</Label>
                <Input id="report-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="report-to">To</Label>
                <Input id="report-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} className="h-9" />
              </div>
            </>
          ) : (
            <div className="flex items-end">
              <p className="text-xs text-muted-foreground">
                {REPORTS.find((option) => option.value === report)?.hint}
              </p>
            </div>
          )}
        </Card>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={6} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "The report could not be generated."} onRetry={() => void refetch()} />
      ) : !payload ? (
        <EmptyState
          title={preset === "custom" ? "Choose a date range" : "No data"}
          description={preset === "custom" ? "Pick a start and end date to generate this report." : "There is nothing to show for this period yet."}
          icon={BarChart3}
        />
      ) : (
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3 pb-3">
            <div>
              <CardTitle className="text-base">{payload.title}</CardTitle>
              <p className="text-xs text-muted-foreground">
                {payload.from} → {payload.to} · {payload.rows.length} rows · generated from live records
              </p>
            </div>
            <Badge variant="outline" className="gap-1">
              <Table2 className="size-3" aria-hidden />
              {payload.columns.length} columns
            </Badge>
          </CardHeader>
          <CardContent className="p-0">
            {payload.rows.length === 0 ? (
              <EmptyState title="No rows for this period" description="Try a wider date range." className="border-0" />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {payload.columns.map((column) => (
                        <TableHead key={column.key} className={column.type === "text" ? "" : "text-right"}>
                          {column.label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {payload.rows.map((row, index) => (
                      <TableRow key={index}>
                        {payload.columns.map((column) => (
                          <TableCell
                            key={column.key}
                            className={cn(
                              column.type === "text" ? "text-sm" : "text-right tabular-nums",
                              column.type === "text" && "capitalize"
                            )}
                          >
                            {formatCell(row[column.key], column.type)}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            {totals.length > 0 && payload.rows.length > 0 ? (
              <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-1 border-t border-border bg-muted/40 px-4 py-3">
                {totals.map((total) => (
                  <p key={total.label} className="text-xs">
                    <span className="text-muted-foreground">{total.label}: </span>
                    <span className="font-semibold tabular-nums">
                      {formatCell(total.value, total.type as ReportColumn["type"])}
                    </span>
                  </p>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}

      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Download className="size-3" aria-hidden />
        Exports are generated on the server from the same records you see here — no client-side recalculation.
      </p>
    </div>
  );
}
