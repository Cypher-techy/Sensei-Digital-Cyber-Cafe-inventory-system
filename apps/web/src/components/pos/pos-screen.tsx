"use client";

import * as React from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Clock,
  History,
  Loader2,
  Pause,
  RefreshCw,
  Smartphone,
  X,
} from "lucide-react";
import { formatMoney } from "@sensei/shared";
import { newIdempotencyKey } from "@/lib/utils";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { useCustomers, useSales, usePaymentStatus } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCart, type CartLine } from "@/components/pos/cart-store";
import { ProductGrid } from "@/components/pos/product-grid";
import { CartPanel } from "@/components/pos/cart-panel";
import { PaymentDialog, type PaymentLeg } from "@/components/pos/payment-dialog";
import { Receipt, ReceiptPrintFrame, type ReceiptData } from "@/components/pos/receipt";
import { SearchInput } from "@/components/shared/search-input";
import { cn } from "@/lib/utils";
import type { CheckoutResult, Customer } from "@sensei/shared";

interface CheckoutResponse {
  sale: CheckoutResult;
  mpesa: Array<{ payment_id: string; started: boolean; message: string }>;
}

interface CompletedSale {
  sale: CheckoutResult;
  receipt: ReceiptData;
  pendingPaymentId?: string;
}

export function PosScreen({ cashierName }: { cashierName: string }) {
  const { session } = useSession();
  const queryClient = useQueryClient();
  const { state, dispatch, totals, toCheckoutItems } = useCart();

  const [paymentOpen, setPaymentOpen] = React.useState(false);
  const [customerPickerOpen, setCustomerPickerOpen] = React.useState(false);
  const [holdsOpen, setHoldsOpen] = React.useState(false);
  const [receiptOpen, setReceiptOpen] = React.useState(false);
  const [completed, setCompleted] = React.useState<CompletedSale | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [scanFeedback, setScanFeedback] = React.useState<string | null>(null);
  const [barcodeBuffer, setBarcodeBuffer] = React.useState("");

  const idempotencyKey = React.useRef<string>(newIdempotencyKey());

  const { data: heldSales, refetch: refetchHolds } = useSales({ status: "held", page_size: 20 });

  const business = session?.business;

  // USB barcode scanners type quickly and finish with Enter.
  React.useEffect(() => {
    let buffer = "";
    let lastKey = 0;

    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typingInField =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

      if (typingInField) return;

      const now = Date.now();
      if (now - lastKey > 120) buffer = "";
      lastKey = now;

      if (event.key === "Enter") {
        if (buffer.length >= 6) {
          void scanBarcode(buffer);
          event.preventDefault();
        }
        buffer = "";
        setBarcodeBuffer("");
        return;
      }

      if (event.key.length === 1) {
        buffer += event.key;
        if (buffer.length >= 6) setBarcodeBuffer(buffer);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function scanBarcode(barcode: string) {
    try {
      const response = await apiFetch<{
        product: {
          id: string;
          name: string;
          sku: string;
          retail_price: string;
          stock_quantity: string;
          reserved_quantity: string;
          track_stock: boolean;
        };
      }>(`/products/lookup?barcode=${encodeURIComponent(barcode)}`);

      const product = response.product;
      dispatch({
        type: "add",
        line: {
          kind: "product",
          productId: product.id,
          name: product.name,
          sku: product.sku,
          unitPrice: Number(product.retail_price),
          quantity: 1,
          discount: 0,
          trackStock: product.track_stock,
          stockAvailable: Number(product.stock_quantity) - Number(product.reserved_quantity ?? 0),
        },
      });
      setScanFeedback(`Added ${product.name}`);
    } catch (error) {
      setScanFeedback(error instanceof ApiClientError ? error.message : "That barcode is not recognised");
    } finally {
      setBarcodeBuffer("");
      window.setTimeout(() => setScanFeedback(null), 3200);
    }
  }

  function resetCart() {
    dispatch({ type: "clear" });
    idempotencyKey.current = newIdempotencyKey();
  }

  async function submitSale(legs: PaymentLeg[], cashTendered: number, hold = false) {
    setSubmitting(true);
    try {
      const response = await apiFetch<CheckoutResponse>("/sales/checkout", {
        method: "POST",
        body: {
          customer_id: state.customerId,
          items: toCheckoutItems(),
          discount_total: state.orderDiscount,
          payments: hold ? [] : legs.map((leg) => ({ method: leg.method, amount: leg.amount, phone: leg.phone, reference: leg.reference })),
          cash_tendered: cashTendered || undefined,
          hold,
          hold_label: hold ? (state.customerName ?? `Held ${new Date().toLocaleTimeString("en-KE")}`) : undefined,
          resume_sale_id: state.resumeSaleId ?? undefined,
          notes: state.notes || undefined,
          idempotency_key: idempotencyKey.current,
        },
      });

      const sale = response.sale;

      if (hold) {
        setHoldsOpen(false);
        resetCart();
        void refetchHolds();
        return;
      }

      const mpesaPending = response.mpesa.find((entry) => entry.started);

      setCompleted({
        sale,
        pendingPaymentId: mpesaPending?.payment_id,
        receipt: {
          receipt_number: sale.receipt_number ?? sale.sale_number,
          verification_code: sale.receipt_verification_code ?? "—",
          sale_number: sale.sale_number,
          customer_name: state.customerName,
          cashier_name: cashierName,
          created_at: new Date().toISOString(),
          subtotal: sale.subtotal,
          discount_total: sale.discount_total,
          tax_total: sale.tax_total,
          total: sale.total,
          amount_paid: sale.amount_paid,
          amount_due: sale.amount_due,
          change_given: sale.change_given,
          credit_amount: sale.credit_amount,
          items: state.lines.map((line) => ({
            description: line.name,
            sku: line.sku,
            quantity: line.quantity,
            unit_price: line.unitPrice,
            discount_amount: line.discount,
            line_total: line.unitPrice * line.quantity - line.discount,
          })),
          payments: sale.payments.map((payment) => ({
            method: payment.method,
            amount: payment.amount,
            reference: payment.reference,
            status: payment.status,
          })),
          business: {
            name: business?.name ?? "Sensei Digital Cyber Cafe",
            address: business?.address,
            phone: business?.phone,
            email: business?.email,
            footer: business?.receipt_footer,
          },
          verificationUrl: sale.receipt_verification_code
            ? `${typeof window !== "undefined" ? window.location.origin : ""}/verify/${sale.receipt_verification_code}`
            : undefined,
        },
      });

      setPaymentOpen(false);
      setReceiptOpen(true);
      resetCart();

      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      void refetchHolds();
    } catch (error) {
      // The sale may still have been committed: refresh the catalogue/holds and
      // keep the cart so the cashier can retry safely with the same key.
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void refetchHolds();
      throw error;
    } finally {
      setSubmitting(false);
    }
  }

  function loadHeldSale(sale: {
    id: string;
    hold_label?: string | null;
    customer?: { id: string; full_name: string } | null;
    notes?: string | null;
    items?: Array<{
      id: string;
      product_id: string | null;
      service_id: string | null;
      description: string;
      sku: string | null;
      quantity: string;
      unit_price: string;
      discount_amount: string | null;
    }>;
  }) {
    const lines: CartLine[] = (sale.items ?? []).map((item, index) => ({
      key: `hold-${item.id ?? index}`,
      kind: item.product_id ? "product" : "service",
      productId: item.product_id ?? undefined,
      serviceId: item.service_id ?? undefined,
      name: item.description,
      sku: item.sku,
      unitPrice: Number(item.unit_price),
      quantity: Number(item.quantity),
      discount: Number(item.discount_amount ?? 0),
    }));

    dispatch({
      type: "load-hold",
      lines,
      saleId: sale.id,
      customerId: sale.customer?.id ?? null,
      customerName: sale.customer?.full_name ?? sale.hold_label ?? null,
      notes: sale.notes ?? "",
    });
    setHoldsOpen(false);
  }

  return (
    <div className="flex h-[calc(100dvh-4rem)] flex-col">
      {/* POS header */}
      <div className="no-print flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 sm:px-4">
        <h1 className="text-sm font-semibold sm:text-base">Point of sale</h1>
        <Badge variant="secondary" className="text-[10px] uppercase tracking-wide">
          {cashierName}
        </Badge>

        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="outline" size="sm" onClick={() => setHoldsOpen(true)}>
            <Pause className="size-4" aria-hidden />
            Held
            {heldSales && heldSales.data.length > 0 ? (
              <Badge variant="warning" className="ml-1 px-1.5 text-[10px]">
                {heldSales.data.length}
              </Badge>
            ) : null}
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/sales">
              <History className="size-4" aria-hidden />
              Sales
            </Link>
          </Button>
          <Button variant="ghost" size="icon" aria-label="Refresh catalogue" onClick={() => void queryClient.invalidateQueries({ queryKey: ["products"] })}>
            <RefreshCw className="size-4" aria-hidden />
          </Button>
        </div>
      </div>

      {state.resumeSaleId ? (
        <div className="no-print flex items-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-1.5 text-xs sm:px-4">
          <Clock className="size-3.5" aria-hidden />
          Resuming a held bill. Completing it will replace the held copy.
          <button
            type="button"
            className="ml-auto underline-offset-2 hover:underline"
            onClick={() => dispatch({ type: "clear" })}
          >
            Start a new sale
          </button>
        </div>
      ) : null}

      {scanFeedback ? (
        <div className="no-print border-b border-primary/20 bg-primary/8 px-3 py-1.5 text-xs sm:px-4">{scanFeedback}</div>
      ) : null}

      {barcodeBuffer ? (
        <div className="no-print border-b border-border bg-muted/60 px-3 py-1 text-xs tabular-nums sm:px-4">
          Scanning… {barcodeBuffer}
        </div>
      ) : null}

      <div className="grid min-h-0 flex-1 lg:grid-cols-[1fr_380px]">
        <div className="min-h-0 border-r border-border">
          <ProductGrid onAdd={(line) => dispatch({ type: "add", line })} />
        </div>
        <div className="min-h-0 bg-card">
          <CartPanel
            lines={state.lines}
            totals={totals}
            customerName={state.customerName}
            orderDiscount={state.orderDiscount}
            dispatch={dispatch}
            disabled={submitting}
            onClear={resetCart}
            onHold={() => void submitSale([], 0, true).catch(() => undefined)}
            onPay={() => setPaymentOpen(true)}
            onPickCustomer={() => setCustomerPickerOpen(true)}
          />
        </div>
      </div>

      {/* Payment */}
      <PaymentDialog
        open={paymentOpen}
        onOpenChange={setPaymentOpen}
        total={totals.total}
        customerName={state.customerName}
        canUseCredit={Boolean(state.customerId)}
        creditAvailable={Math.max(0, state.customerCreditLimit - state.customerBalance)}
        submitting={submitting}
        onConfirm={(legs, cashTendered) => {
          void submitSale(legs, cashTendered).catch((error: unknown) => {
            if (error instanceof ApiClientError) setScanFeedback(error.message);
          });
        }}
      />

      {/* Customer picker */}
      <CustomerPicker
        open={customerPickerOpen}
        onOpenChange={setCustomerPickerOpen}
        onSelect={(customer) => {
          dispatch({
            type: "set-customer",
            id: customer?.id ?? null,
            name: customer?.full_name ?? null,
            creditLimit: Number(customer?.credit_limit ?? 0),
            balance: Number(customer?.outstanding_balance ?? 0),
          });
          setCustomerPickerOpen(false);
        }}
      />

      {/* Held sales */}
      <Dialog open={holdsOpen} onOpenChange={setHoldsOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Held bills</DialogTitle>
          </DialogHeader>
          {(heldSales?.data ?? []).length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No bills are on hold.</p>
          ) : (
            <ul className="divide-y divide-border/70">
              {(heldSales?.data ?? []).map((sale) => (
                <li key={sale.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{sale.hold_label ?? sale.sale_number}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {sale.sale_number} · {Number(sale.item_count ?? 0)} items ·{" "}
                      {new Date(sale.created_at).toLocaleTimeString("en-KE", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" })}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold tabular-nums">{formatMoney(Number(sale.total))}</span>
                    <Button size="sm" variant="outline" onClick={() => loadHeldSale(sale as never)}>
                      Resume
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      {/* Receipt */}
      <Dialog
        open={receiptOpen}
        onOpenChange={(open) => {
          setReceiptOpen(open);
          if (!open) setCompleted(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader className="no-print">
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="size-5 text-success" aria-hidden />
              Sale completed
            </DialogTitle>
          </DialogHeader>

          {completed ? (
            <>
              <div className="no-print rounded-lg border border-border bg-muted/40 p-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Sale</span>
                  <span className="font-medium">{completed.sale.sale_number}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Total</span>
                  <span className="font-semibold tabular-nums">{formatMoney(Number(completed.sale.total))}</span>
                </div>
                {Number(completed.sale.change_given) > 0 ? (
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Change</span>
                    <span className="tabular-nums">{formatMoney(Number(completed.sale.change_given))}</span>
                  </div>
                ) : null}
                {Number(completed.sale.amount_due) > 0 ? (
                  <div className="flex items-center justify-between text-warning">
                    <span>Balance due</span>
                    <span className="font-semibold tabular-nums">{formatMoney(Number(completed.sale.amount_due))}</span>
                  </div>
                ) : null}
              </div>

              {completed.pendingPaymentId ? (
                <MpesaPendingNotice paymentId={completed.pendingPaymentId} />
              ) : null}

              <ReceiptPrintFrame className="max-h-[46vh] overflow-auto border border-border">
                <Receipt data={completed.receipt} width={80} />
              </ReceiptPrintFrame>

              <div className="no-print flex items-center justify-between gap-2">
                <Button variant="outline" size="sm" onClick={() => window.print()}>
                  Print receipt
                </Button>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" asChild>
                    <Link href={`/sales/${completed.sale.sale_id}`}>Open sale</Link>
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setReceiptOpen(false);
                      setCompleted(null);
                    }}
                  >
                    New sale
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * M-Pesa confirmation is never assumed: this polls the authoritative payment
 * record until Safaricom's callback settles it.
 */
function MpesaPendingNotice({ paymentId }: { paymentId: string }) {
  const { data } = usePaymentStatus({ paymentId, enabled: true });
  const status = data?.payment?.status ?? "pending";

  if (status === "successful") {
    return (
      <div className="no-print flex items-start gap-2 rounded-lg border border-success/30 bg-success/8 p-3 text-sm">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
        <div>
          <p className="font-medium">M-Pesa confirmed</p>
          <p className="text-xs text-muted-foreground">
            Receipt {(data?.payment?.provider_reference as string) ?? ""} · payment settled.
          </p>
        </div>
      </div>
    );
  }

  if (status === "failed" || status === "cancelled") {
    return (
      <div className="no-print flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-sm">
        <X className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <div>
          <p className="font-medium">M-Pesa did not complete</p>
          <p className="text-xs text-muted-foreground">
            {data?.payment?.failure_reason ?? "The customer may have cancelled or timed out."} You can retry from the sale page.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="no-print flex items-start gap-2 rounded-lg border border-warning/35 bg-warning/10 p-3 text-sm">
      <Smartphone className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div>
        <p className="font-medium">Waiting for M-Pesa confirmation</p>
        <p className="text-xs text-muted-foreground">
          The customer must enter their PIN. This screen updates automatically — do not mark the sale as paid manually.
        </p>
      </div>
    </div>
  );
}

function CustomerPicker({
  open,
  onOpenChange,
  onSelect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (customer: Customer | null) => void;
}) {
  const [search, setSearch] = React.useState("");
  const { data, isLoading } = useCustomers({ search: search || undefined, page_size: 12 });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Attach a customer</DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          <SearchInput value={search} onChange={setSearch} placeholder="Search by name, phone or code…" autoFocus />

          <Button variant="outline" className="w-full justify-start" onClick={() => onSelect(null)}>
            Walk-in customer (no account)
          </Button>

          <div className="max-h-72 overflow-y-auto scrollbar-thin">
            {isLoading ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Searching…</p>
            ) : (data?.data ?? []).length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No customers match.</p>
            ) : (
              <ul className="divide-y divide-border/70">
                {(data?.data ?? []).map((customer) => (
                  <li key={customer.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(customer)}
                      className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition-colors hover:bg-accent/50"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{customer.full_name}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {customer.customer_code} · {customer.phone ?? "no phone"}
                        </p>
                      </div>
                      <div className="text-right text-xs">
                        {customer.credit_enabled ? (
                          <Badge variant={Number(customer.outstanding_balance) > 0 ? "warning" : "success"}>
                            {formatMoney(Number(customer.outstanding_balance))} owed
                          </Badge>
                        ) : (
                          <Badge variant="outline">Cash only</Badge>
                        )}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
