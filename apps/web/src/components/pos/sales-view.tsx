"use client";

import * as React from "react";
import Link from "next/link";
import { Receipt, Search } from "lucide-react";
import { formatDateTime, SALE_STATUSES, SALE_STATUS_LABELS } from "@sensei/shared";
import { useSales } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { DataPagination } from "@/components/shared/data-pagination";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { SaleStatusBadge } from "@/components/shared/status-badge";
import { Money } from "@/components/shared/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

const QUICK_FILTERS = [
  { value: "all", label: "All sales" },
  { value: "completed", label: "Completed" },
  { value: "held", label: "Held" },
  { value: "pending_payment", label: "Awaiting payment" },
  { value: "refunded,partially_refunded", label: "Refunded" },
  { value: "cancelled", label: "Cancelled" },
];

export function SalesView() {
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState("all");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [page, setPage] = React.useState(1);

  const { data, isLoading, isError, error, refetch } = useSales({
    search: search || undefined,
    status,
    from: from || undefined,
    to: to || undefined,
    page,
    page_size: 25,
  });

  React.useEffect(() => {
    setPage(1);
  }, [search, status, from, to]);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Sales"
        description="Completed, held and refunded transactions. Only completed sales count as revenue."
        actions={
          <Button asChild size="sm">
            <Link href="/pos">
              <Receipt className="size-4" aria-hidden />
              New sale
            </Link>
          </Button>
        }
      >
        <div className="space-y-3">
          <Tabs value={status} onValueChange={setStatus}>
            <TabsList className="h-8 flex-wrap">
              {QUICK_FILTERS.map((filter) => (
                <TabsTrigger key={filter.value} value={filter.value} className="text-xs">
                  {filter.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          <Card className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center">
            <SearchInput value={search} onChange={setSearch} placeholder="Search by sale number…" className="sm:max-w-xs" />
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <label htmlFor="from" className="text-xs text-muted-foreground">
                  From
                </label>
                <input
                  id="from"
                  type="date"
                  value={from}
                  onChange={(event) => setFrom(event.target.value)}
                  className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <label htmlFor="to" className="text-xs text-muted-foreground">
                  To
                </label>
                <input
                  id="to"
                  type="date"
                  value={to}
                  onChange={(event) => setTo(event.target.value)}
                  className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
                />
              </div>
              {from || to ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setFrom("");
                    setTo("");
                  }}
                >
                  Clear
                </Button>
              ) : null}
              <Badge variant="outline" className="ml-auto tabular-nums">
                {data?.pagination.total ?? 0} sales
              </Badge>
            </div>
          </Card>
        </div>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={6} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Sales could not be loaded."} onRetry={() => void refetch()} />
      ) : (data?.data ?? []).length === 0 ? (
        <EmptyState
          title="No sales found"
          description="Adjust the filters, or open the POS to make the first sale."
          icon={Search}
          action={
            <Button asChild size="sm">
              <Link href="/pos">Open POS</Link>
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Sale</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Cashier</TableHead>
                <TableHead>When</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Due</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.data ?? []).map((sale) => (
                <TableRow key={sale.id}>
                  <TableCell>
                    <Link href={`/sales/${sale.id}`} className="font-medium hover:underline">
                      {sale.sale_number}
                    </Link>
                    {sale.hold_label ? (
                      <p className="text-xs text-muted-foreground">{sale.hold_label}</p>
                    ) : null}
                  </TableCell>
                  <TableCell className="max-w-40 truncate text-sm">
                    {sale.customer?.full_name ?? "Walk-in"}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{sale.cashier?.full_name ?? "—"}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {formatDateTime(sale.created_at)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{Number(sale.item_count ?? 0)}</TableCell>
                  <TableCell className="text-right font-medium"><Money value={sale.total} /></TableCell>
                  <TableCell className="text-right">
                    <Money value={sale.amount_due} muted={Number(sale.amount_due) === 0} />
                  </TableCell>
                  <TableCell>
                    <SaleStatusBadge status={sale.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t border-border px-4">
            <DataPagination page={page} pageSize={25} total={data?.pagination.total ?? 0} onPageChange={setPage} />
          </div>
        </Card>
      )}
    </div>
  );
}

export { SALE_STATUSES, SALE_STATUS_LABELS };
