"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Ban, CreditCard, FileDown, Printer, RotateCcw, Smartphone } from "lucide-react";
import { formatDateTime, formatMoney, formatQuantity } from "@sensei/shared";
import { useCancelSale, usePaymentStatus, useReconcilePayment, useRefund, useSale } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingState } from "@/components/shared/states";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { MethodBadge, PaymentStatusBadge, SaleStatusBadge } from "@/components/shared/status-badge";
import { Money } from "@/components/shared/money";
import { Receipt, ReceiptPrintFrame, type ReceiptData } from "@/components/pos/receipt";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

export function SaleDetailView({ saleId }: { saleId: string }) {
  const { can, session } = useSession();
  const { data, isLoading, isError, error, refetch } = useSale(saleId);
  const cancelSale = useCancelSale();
  const refund = useRefund();
  const reconcile = useReconcilePayment();

  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [refundOpen, setRefundOpen] = React.useState(false);
  const [receiptOpen, setReceiptOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [refundAmount, setRefundAmount] = React.useState("");
  const [refundReason, setRefundReason] = React.useState("");

  const sale = data?.sale;
  const pendingMpesa = (sale?.payments ?? []).find((payment) => payment.method === "mpesa" && payment.status === "pending");

  const { data: livePayment } = usePaymentStatus({
    paymentId: pendingMpesa?.id,
    enabled: Boolean(pendingMpesa?.id),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Sale" />
        <LoadingState rows={4} />
      </div>
    );
  }

  if (isError || !sale) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Sale" />
        <ErrorState
          message={error instanceof Error ? error.message : "This sale could not be found."}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  const items = (sale as unknown as { items?: Array<Record<string, unknown>> }).items ?? [];
  const payments = (sale as unknown as { payments?: Array<Record<string, unknown>> }).payments ?? [];

  const receipt: ReceiptData = {
    receipt_number: (data?.receipt?.receipt_number as string) ?? sale.sale_number,
    verification_code: (data?.receipt?.verification_code as string) ?? "—",
    sale_number: sale.sale_number,
    customer_name: sale.customer?.full_name ?? null,
    cashier_name: sale.cashier?.full_name ?? null,
    created_at: sale.created_at,
    subtotal: sale.subtotal,
    discount_total: sale.discount_total,
    tax_total: sale.tax_total,
    total: sale.total,
    amount_paid: sale.amount_paid,
    amount_due: sale.amount_due,
    change_given: sale.change_given,
    credit_amount: sale.credit_amount,
    items: items.map((item) => ({
      id: item.id as string,
      description: item.description as string,
      sku: item.sku as string,
      quantity: item.quantity as string,
      unit_price: item.unit_price as string,
      discount_amount: item.discount_amount as string,
      line_total: item.line_total as string,
    })),
    payments: payments.map((payment) => ({
      method: payment.method as string,
      amount: payment.amount as string,
      reference: (payment.reference as string) ?? (payment.provider_reference as string),
      status: payment.status as string,
    })),
    business: {
      name: session?.business?.name ?? "Sensei Digital Cyber Cafe",
      address: session?.business?.address,
      phone: session?.business?.phone,
      email: session?.business?.email,
      footer: session?.business?.receipt_footer,
    },
    verificationUrl:
      typeof window !== "undefined" && data?.receipt?.verification_code
        ? `${window.location.origin}/verify/${data.receipt.verification_code}`
        : undefined,
  };

  const settled = livePayment?.payment?.status ?? (pendingMpesa?.status as string | undefined);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={sale.sale_number}
        description={`Created ${formatDateTime(sale.created_at)} · ${sale.customer?.full_name ?? "Walk-in customer"}`}
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href="/sales">
                <ArrowLeft className="size-4" aria-hidden />
                All sales
              </Link>
            </Button>
            <Button variant="outline" size="sm" onClick={() => setReceiptOpen(true)}>
              <Printer className="size-4" aria-hidden />
              Receipt
            </Button>
            {receipt ? (
              <Button variant="outline" size="sm" asChild>
                <a href={`/api/v1/sales/${sale.id}/receipt.pdf`} target="_blank" rel="noreferrer">
                  <FileDown className="size-4" aria-hidden />
                  A4 PDF
                </a>
              </Button>
            ) : null}
            {can("sales.refund") && sale.status === "completed" ? (
              <Button variant="outline" size="sm" onClick={() => setRefundOpen(true)}>
                <RotateCcw className="size-4" aria-hidden />
                Refund
              </Button>
            ) : null}
            {can("sales.cancel") && ["held", "pending_payment", "completed"].includes(sale.status) ? (
              <Button variant="outline" size="sm" className="text-destructive" onClick={() => setCancelOpen(true)}>
                <Ban className="size-4" aria-hidden />
                Cancel
              </Button>
            ) : null}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SaleStatusBadge status={sale.status} />
        <Badge variant="outline" className="capitalize">
          Payment: {sale.payment_status.replace(/_/g, " ")}
        </Badge>
        {sale.hold_label ? <Badge variant="warning">Held: {sale.hold_label}</Badge> : null}
        {sale.workstation_session_id ? <Badge variant="info">Internet session</Badge> : null}
      </div>

      {pendingMpesa ? (
        <Card className="mb-4 border-warning/35 bg-warning/8">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3.5">
            <div className="flex items-start gap-2.5">
              <Smartphone className="mt-0.5 size-4 text-warning" aria-hidden />
              <div>
                <p className="text-sm font-medium">
                  {settled === "successful"
                    ? "M-Pesa payment confirmed"
                    : settled === "failed" || settled === "cancelled"
                      ? "M-Pesa payment did not complete"
                      : "M-Pesa payment pending"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatMoney(pendingMpesa.amount)} · {(pendingMpesa.payer_phone as string) ?? "phone on file"}
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void reconcile.mutateAsync({ attempt_id: (livePayment?.attempt?.id as string) ?? "" })}
                disabled={!livePayment?.attempt?.id || reconcile.isPending}
              >
                Check with Safaricom
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Card className="overflow-hidden">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Items</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Price</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id as string}>
                    <TableCell>
                      <p className="text-sm font-medium">{item.description as string}</p>
                      <p className="text-xs uppercase text-muted-foreground">{(item.sku as string) ?? "service"}</p>
                    </TableCell>
                    <TableCell className="text-right"><QuantityText value={item.quantity as string} /></TableCell>
                    <TableCell className="text-right"><Money value={item.unit_price as string} /></TableCell>
                    <TableCell className="text-right font-medium"><Money value={item.line_total as string} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            <div className="space-y-1.5 border-t border-border p-4 text-sm">
              <Row label="Subtotal" value={<Money value={sale.subtotal} />} />
              {Number(sale.discount_total) > 0 ? <Row label="Discount" value={<Money value={sale.discount_total} />} /> : null}
              <Row label="Tax" value={<Money value={sale.tax_total} />} muted />
              <Separator />
              <Row label="Total" value={<Money value={sale.total} className="text-base font-semibold" />} />
              <Row label="Paid" value={<Money value={sale.amount_paid} />} />
              {Number(sale.amount_due) > 0 ? (
                <Row label="Balance due" value={<Money value={sale.amount_due} className="text-warning" />} />
              ) : null}
              {Number(sale.change_given) > 0 ? <Row label="Change" value={<Money value={sale.change_given} />} /> : null}
              {Number(sale.credit_amount) > 0 ? <Row label="On account" value={<Money value={sale.credit_amount} />} /> : null}
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Payments</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 pt-0">
              {payments.length === 0 ? (
                <p className="py-3 text-sm text-muted-foreground">No payments recorded.</p>
              ) : (
                payments.map((payment) => (
                  <div key={payment.id as string} className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <MethodBadge method={payment.method as string} />
                        <PaymentStatusBadge status={payment.status as string} />
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {(payment.reference as string) ?? (payment.provider_reference as string) ?? "—"}
                        {payment.payer_phone ? ` · ${payment.payer_phone as string}` : ""}
                      </p>
                    </div>
                    <Money value={payment.amount as string} className="text-sm font-medium" />
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-sm">
              <Row label="Cashier" value={sale.cashier?.full_name ?? "—"} />
              <Row label="Customer" value={sale.customer?.full_name ?? "Walk-in"} />
              <Row label="Items" value={String(sale.item_count ?? items.length)} />
              {sale.completed_at ? <Row label="Completed" value={formatDateTime(sale.completed_at)} /> : null}
              {sale.cancelled_at ? <Row label="Cancelled" value={formatDateTime(sale.cancelled_at)} /> : null}
              {sale.cancel_reason ? <Row label="Reason" value={sale.cancel_reason} /> : null}
              {sale.notes ? (
                <div className="pt-1">
                  <p className="text-xs text-muted-foreground">Notes</p>
                  <p className="text-sm">{sale.notes}</p>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel this sale?"
        description="Stock reserved by this sale is released and the transaction is reversed in accounting. This cannot be undone."
        confirmLabel="Cancel sale"
        destructive
        pending={cancelSale.isPending}
        onConfirm={() => {
          void cancelSale
            .mutateAsync({ id: saleId, reason })
            .then(() => {
              setCancelOpen(false);
              setReason("");
              void refetch();
            })
            .catch(() => undefined);
        }}
      >
        <Label htmlFor="cancel-reason" className="text-xs">
          Reason (required)
        </Label>
        <Textarea
          id="cancel-reason"
          rows={2}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="e.g. Customer changed their mind before paying"
        />
      </ConfirmDialog>

      <Dialog open={refundOpen} onOpenChange={setRefundOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Process a refund</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="refund-amount">Amount</Label>
              <Input
                id="refund-amount"
                value={refundAmount}
                onChange={(event) => setRefundAmount(event.target.value)}
                inputMode="decimal"
                placeholder={formatMoney(Number(sale.total))}
              />
              <p className="text-xs text-muted-foreground">Maximum refundable: {formatMoney(Number(sale.total))}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="refund-reason">Reason</Label>
              <Textarea
                id="refund-reason"
                rows={2}
                value={refundReason}
                onChange={(event) => setRefundReason(event.target.value)}
                placeholder="Why is this being refunded?"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRefundOpen(false)} disabled={refund.isPending}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                void refund
                  .mutateAsync({
                    sale_id: saleId,
                    amount: Number(refundAmount),
                    method: "cash",
                    reason: refundReason,
                    restock: true,
                  })
                  .then(() => {
                    setRefundOpen(false);
                    setRefundAmount("");
                    setRefundReason("");
                    void refetch();
                  })
                  .catch(() => undefined);
              }}
              disabled={refund.isPending || Number(refundAmount) <= 0 || refundReason.trim().length < 5}
            >
              Refund {refundAmount ? formatMoney(Number(refundAmount)) : ""}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={receiptOpen} onOpenChange={setReceiptOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="size-4" aria-hidden />
              Receipt {receipt.receipt_number}
            </DialogTitle>
          </DialogHeader>
          <ReceiptPrintFrame className="max-h-[58vh] overflow-auto border border-border">
            <Receipt data={receipt} width={80} />
          </ReceiptPrintFrame>
          <div className="flex justify-between gap-2">
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="size-4" aria-hidden />
              Print
            </Button>
            <Button size="sm" onClick={() => setReceiptOpen(false)}>
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Row({ label, value, muted }: { label: string; value: React.ReactNode; muted?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={muted ? "text-xs text-muted-foreground" : "text-sm"}>{value}</span>
    </div>
  );
}

function QuantityText({ value }: { value: string }) {
  return <span className="tabular-nums">{formatQuantity(value)}</span>;
}
