"use client";

import * as React from "react";
import { Banknote, CheckCircle2, CreditCard, Landmark, Loader2, Smartphone, UserRound } from "lucide-react";
import { formatMoney, PAYMENT_METHOD_LABELS, type PaymentMethod } from "@sensei/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export interface PaymentLeg {
  method: PaymentMethod;
  amount: number;
  phone?: string;
  reference?: string;
}

const QUICK_CASH = [50, 100, 200, 500, 1000];

const METHOD_ICONS: Record<string, typeof Banknote> = {
  cash: Banknote,
  mpesa: Smartphone,
  card: CreditCard,
  bank_transfer: Landmark,
  customer_credit: UserRound,
};

export function PaymentDialog({
  open,
  onOpenChange,
  total,
  customerName,
  creditAvailable,
  canUseCredit,
  submitting,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  total: number;
  customerName: string | null;
  creditAvailable: number;
  canUseCredit: boolean;
  submitting: boolean;
  onConfirm: (legs: PaymentLeg[], cashTendered: number) => void;
}) {
  const [method, setMethod] = React.useState<PaymentMethod>("cash");
  const [legs, setLegs] = React.useState<PaymentLeg[]>([]);
  const [amountDraft, setAmountDraft] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [cashTendered, setCashTendered] = React.useState("");

  const paid = legs.reduce((sum, leg) => sum + leg.amount, 0);
  const remaining = Math.max(0, Math.round((total - paid) * 100) / 100);
  const change = Math.max(0, (Number(cashTendered) || 0) - (legs.find((leg) => leg.method === "cash")?.amount ?? 0));

  React.useEffect(() => {
    if (open) {
      setLegs([]);
      setAmountDraft("");
      setPhone("");
      setReference("");
      setCashTendered("");
      setMethod("cash");
    }
  }, [open]);

  React.useEffect(() => {
    setAmountDraft(remaining > 0 ? remaining.toFixed(2) : "");
  }, [remaining]);

  function addLeg() {
    const amount = Number(amountDraft);
    if (!Number.isFinite(amount) || amount <= 0) return;

    if (method === "mpesa" && phone.replace(/\D/g, "").length < 9) return;
    if ((method === "card" || method === "bank_transfer") && reference.trim().length < 3) return;
    if (method === "customer_credit" && amount > creditAvailable) return;

    setLegs((current) => [
      ...current.filter((leg) => leg.method !== method),
      {
        method,
        amount: Math.min(amount, remaining > 0 ? remaining : amount),
        phone: method === "mpesa" ? phone : undefined,
        reference: method === "card" || method === "bank_transfer" ? reference : undefined,
      },
    ]);
    setAmountDraft("");
    setReference("");
  }

  function confirm() {
    const finalLegs = legs.length > 0 ? legs : [{ method, amount: total, phone: method === "mpesa" ? phone : undefined }];
    onConfirm(finalLegs, Number(cashTendered) || 0);
  }

  const methods: PaymentMethod[] = canUseCredit
    ? ["cash", "mpesa", "card", "bank_transfer", "customer_credit"]
    : ["cash", "mpesa", "card", "bank_transfer"];

  const canAdd =
    Number(amountDraft) > 0 &&
    (method !== "mpesa" || phone.replace(/\D/g, "").length >= 9) &&
    (!["card", "bank_transfer"].includes(method) || reference.trim().length >= 3) &&
    (method !== "customer_credit" || Number(amountDraft) <= creditAvailable);

  const readyToCharge = legs.length === 0 ? remaining <= 0.009 || legs.length === 0 : paid >= total - 0.009;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Take payment</DialogTitle>
          <DialogDescription>
            {customerName ? `${customerName} · ` : "Walk-in · "}
            Amount due <span className="font-semibold text-foreground">{formatMoney(total)}</span>
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-lg border border-border bg-muted/40 p-3">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-muted-foreground">Remaining</span>
              <span className="text-lg font-semibold tabular-nums">{formatMoney(remaining)}</span>
            </div>
            {legs.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {legs.map((leg) => (
                  <li key={leg.method} className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2 className="size-3.5 text-success" aria-hidden />
                      {PAYMENT_METHOD_LABELS[leg.method]}
                      {leg.phone ? <span className="text-muted-foreground">· {leg.phone}</span> : null}
                    </span>
                    <button
                      type="button"
                      onClick={() => setLegs((current) => current.filter((item) => item.method !== leg.method))}
                      className="tabular-nums text-muted-foreground underline-offset-2 hover:text-destructive hover:underline"
                    >
                      {formatMoney(leg.amount)}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <Tabs value={method} onValueChange={(value) => setMethod(value as PaymentMethod)}>
            <TabsList className="grid h-auto w-full grid-cols-5 gap-1 bg-muted p-1">
              {methods.map((option) => {
                const Icon = METHOD_ICONS[option] ?? Banknote;
                const disabled = option === "customer_credit" && creditAvailable <= 0;
                return (
                  <TabsTrigger
                    key={option}
                    value={option}
                    disabled={disabled}
                    className="flex h-14 flex-col gap-1 px-1 text-[10px] data-[state=active]:bg-background"
                  >
                    <Icon className="size-4" aria-hidden />
                    <span className="truncate">{PAYMENT_METHOD_LABELS[option].replace(" Transfer", "")}</span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pay-amount" className="text-xs">
                Amount
              </Label>
              <Input
                id="pay-amount"
                value={amountDraft}
                onChange={(event) => setAmountDraft(event.target.value)}
                inputMode="decimal"
                className="text-lg tabular-nums"
                placeholder="0.00"
              />
              {method === "cash" ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {QUICK_CASH.map((value) => (
                    <Button
                      key={value}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => {
                        setAmountDraft(String(value));
                        setCashTendered(String(value));
                      }}
                    >
                      {value}
                    </Button>
                  ))}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => {
                      setAmountDraft(remaining.toFixed(2));
                      setCashTendered(remaining.toFixed(2));
                    }}
                  >
                    Exact
                  </Button>
                </div>
              ) : null}
            </div>

            {method === "mpesa" ? (
              <div className="space-y-1.5">
                <Label htmlFor="pay-phone" className="text-xs">
                  M-Pesa phone number
                </Label>
                <Input
                  id="pay-phone"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  inputMode="tel"
                  placeholder="07XX XXX XXX"
                />
                <p className="text-[11px] text-muted-foreground">
                  An STK Push is sent after the bill is saved. The payment stays pending until Safaricom confirms it.
                </p>
              </div>
            ) : null}

            {method === "card" || method === "bank_transfer" ? (
              <div className="space-y-1.5">
                <Label htmlFor="pay-reference" className="text-xs">
                  {method === "card" ? "Terminal / approval code" : "Bank transaction reference"}
                </Label>
                <Input
                  id="pay-reference"
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  placeholder="e.g. 458123"
                />
              </div>
            ) : null}

            {method === "cash" ? (
              <div className="space-y-1.5">
                <Label htmlFor="pay-tendered" className="text-xs">
                  Cash received (for change)
                </Label>
                <Input
                  id="pay-tendered"
                  value={cashTendered}
                  onChange={(event) => setCashTendered(event.target.value)}
                  inputMode="decimal"
                  placeholder={remaining.toFixed(2)}
                />
                {Number(cashTendered) > 0 ? (
                  <p className={cn("text-xs font-medium", change > 0 ? "text-success" : "text-muted-foreground")}>
                    Change: {formatMoney(change)}
                  </p>
                ) : null}
              </div>
            ) : null}

            {method === "customer_credit" ? (
              <p className="rounded-md bg-warning/10 px-2.5 py-2 text-[11px] text-[oklch(0.42_0.12_70)]">
                Credit available {formatMoney(creditAvailable)}. Anything unpaid becomes an outstanding balance on the
                customer account.
              </p>
            ) : null}

            {legs.length > 0 || remaining > 0 ? (
              <Button type="button" variant="outline" size="sm" className="w-full" onClick={addLeg} disabled={!canAdd}>
                Add {PAYMENT_METHOD_LABELS[method]} payment
              </Button>
            ) : null}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={confirm} disabled={submitting || !readyToCharge || (method === "mpesa" && legs.length === 0 && phone.replace(/\D/g, "").length < 9)}>
            {submitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            {submitting ? "Processing…" : `Charge ${formatMoney(total)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
