"use client";

import * as React from "react";
import Link from "next/link";
import { CreditCard, RefreshCw, Smartphone } from "lucide-react";
import { formatDateTime } from "@sensei/shared";
import { usePayments, useReconcilePayment } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { DataPagination } from "@/components/shared/data-pagination";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { MethodBadge, PaymentStatusBadge } from "@/components/shared/status-badge";
import { Money } from "@/components/shared/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function PaymentsView() {
  const { can } = useSession();
  const [method, setMethod] = React.useState("all");
  const [status, setStatus] = React.useState("all");
  const [page, setPage] = React.useState(1);

  const { data, isLoading, isError, error, refetch, isFetching } = usePayments({
    method,
    status,
    page,
    page_size: 25,
  });

  const reconcile = useReconcilePayment();

  React.useEffect(() => {
    setPage(1);
  }, [method, status]);

  const pendingCount = (data?.data ?? []).filter((payment) => payment.status === "pending").length;

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Payments"
        description="Every payment instrument recorded. A pending M-Pesa prompt is never counted as revenue until Safaricom confirms it."
        actions={
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className="size-4" aria-hidden />
            Refresh
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Select value={method} onValueChange={setMethod}>
            <SelectTrigger className="h-9 w-[150px]">
              <SelectValue placeholder="Method" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All methods</SelectItem>
              <SelectItem value="cash">Cash</SelectItem>
              <SelectItem value="mpesa">M-Pesa</SelectItem>
              <SelectItem value="card">Card</SelectItem>
              <SelectItem value="bank_transfer">Bank transfer</SelectItem>
              <SelectItem value="customer_credit">Customer credit</SelectItem>
            </SelectContent>
          </Select>

          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="h-9 w-[150px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="successful">Successful</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="failed">Failed</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
              <SelectItem value="refunded">Refunded</SelectItem>
            </SelectContent>
          </Select>

          {pendingCount > 0 ? (
            <Badge variant="warning">
              <Smartphone className="mr-1 size-3" aria-hidden />
              {pendingCount} awaiting confirmation
            </Badge>
          ) : null}

          <Badge variant="outline" className="ml-auto tabular-nums">
            {data?.pagination.total ?? 0} payments
          </Badge>
        </div>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={6} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Payments could not be loaded."} onRetry={() => void refetch()} />
      ) : (data?.data ?? []).length === 0 ? (
        <EmptyState title="No payments recorded" description="Payments appear here as soon as a sale is charged." icon={CreditCard} />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Payment</TableHead>
                <TableHead>Sale</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>When</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.data ?? []).map((payment) => (
                <TableRow key={payment.id}>
                  <TableCell className="font-medium">{payment.payment_number}</TableCell>
                  <TableCell>
                    {payment.sale ? (
                      <Link href={`/sales/${payment.sale.id}`} className="text-sm hover:underline">
                        {payment.sale.sale_number}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell><MethodBadge method={payment.method} /></TableCell>
                  <TableCell className="max-w-40 truncate text-xs text-muted-foreground">
                    {payment.reference ?? payment.provider_reference ?? payment.payer_phone ?? "—"}
                  </TableCell>
                  <TableCell className="text-right font-medium"><Money value={payment.amount} /></TableCell>
                  <TableCell><PaymentStatusBadge status={payment.status} /></TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(payment.created_at)}</TableCell>
                  <TableCell className="text-right">
                    {can("payments.reconcile") && payment.method === "mpesa" && payment.status === "pending" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void reconcile.mutateAsync({
                            attempt_id: (payment as unknown as { attempt_id?: string }).attempt_id ?? payment.id,
                          })
                        }
                        disabled={reconcile.isPending}
                      >
                        Check
                      </Button>
                    ) : null}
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
