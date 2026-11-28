"use client";

import * as React from "react";
import { AlertTriangle, History, Save } from "lucide-react";
import { formatDateTime, ROLE_LABELS, type AppRole } from "@sensei/shared";
import { useAuditLogs } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { DataPagination } from "@/components/shared/data-pagination";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";

export function AuditView() {
  const [entity, setEntity] = React.useState("all");
  const [action, setAction] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [page, setPage] = React.useState(1);

  const { data, isLoading, isError, error, refetch } = useAuditLogs({
    entity_type: entity === "all" ? undefined : entity,
    action: action || undefined,
    from: from || undefined,
    to: to || undefined,
    page,
    page_size: 50,
  });

  React.useEffect(() => {
    setPage(1);
  }, [entity, action, from, to]);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Audit trail"
        description="Append-only record of sensitive actions: role changes, refunds, cancellations, stock corrections and payment confirmations."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Select value={entity} onValueChange={setEntity}>
            <SelectTrigger className="h-9 w-[170px]">
              <SelectValue placeholder="Entity" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All entities</SelectItem>
              <SelectItem value="profiles">Staff accounts</SelectItem>
              <SelectItem value="sales">Sales</SelectItem>
              <SelectItem value="payments">Payments</SelectItem>
              <SelectItem value="refunds">Refunds</SelectItem>
              <SelectItem value="expenses">Expenses</SelectItem>
              <SelectItem value="products">Products</SelectItem>
              <SelectItem value="stock_movements">Stock</SelectItem>
              <SelectItem value="purchase_orders">Purchases</SelectItem>
              <SelectItem value="journal_entries">Accounting</SelectItem>
              <SelectItem value="business_settings">Settings</SelectItem>
            </SelectContent>
          </Select>

          <Input value={action} onChange={(event) => setAction(event.target.value)} placeholder="Filter by action" className="h-9 w-[180px]" />

          <div className="flex items-center gap-1.5">
            <label htmlFor="audit-from" className="text-xs text-muted-foreground">From</label>
            <input id="audit-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm" />
          </div>
          <div className="flex items-center gap-1.5">
            <label htmlFor="audit-to" className="text-xs text-muted-foreground">To</label>
            <input id="audit-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} className="h-9 rounded-md border border-input bg-transparent px-2 text-sm" />
          </div>

          <Badge variant="outline" className="ml-auto tabular-nums">
            {data?.pagination.total ?? 0} entries
          </Badge>
        </div>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={8} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "The audit trail could not be loaded."} onRetry={() => void refetch()} />
      ) : (data?.data ?? []).length === 0 ? (
        <EmptyState title="No matching entries" description="Try a wider date range or a different entity." icon={History} />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Entity</TableHead>
                <TableHead>Detail</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.data ?? []).map((log) => (
                <TableRow key={log.id}>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(log.created_at)}</TableCell>
                  <TableCell>
                    <p className="text-sm">{log.actor_email ?? log.actor_id ?? "System"}</p>
                    {log.actor_role ? (
                      <Badge variant="outline" className="mt-0.5 text-[10px]">{ROLE_LABELS[log.actor_role as AppRole] ?? log.actor_role}</Badge>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <code className="rounded bg-muted px-1.5 py-0.5 text-[11px]">{log.action}</code>
                  </TableCell>
                  <TableCell className="text-xs">
                    <span className="capitalize">{log.entity_type.replace(/_/g, " ")}</span>
                    {log.entity_id ? <p className="truncate text-[10px] text-muted-foreground">{log.entity_id}</p> : null}
                  </TableCell>
                  <TableCell className="max-w-80 text-xs text-muted-foreground">{log.description ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t border-border px-4">
            <DataPagination page={page} pageSize={50} total={data?.pagination.total ?? 0} onPageChange={setPage} />
          </div>
        </Card>
      )}
    </div>
  );
}

export { AlertTriangle, Save };
