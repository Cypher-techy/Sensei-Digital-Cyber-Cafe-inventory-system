"use client";

import * as React from "react";
import {
  Minus,
  Pause,
  Plus,
  ShoppingCart,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { formatMoney } from "@sensei/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { lineTotal, type CartLine, type CartTotals, type CartAction } from "@/components/pos/cart-store";

export function CartPanel({
  lines,
  totals,
  customerName,
  orderDiscount,
  dispatch,
  onClear,
  onHold,
  onPay,
  onPickCustomer,
  disabled,
}: {
  lines: CartLine[];
  totals: CartTotals;
  customerName: string | null;
  orderDiscount: number;
  dispatch: React.Dispatch<CartAction>;
  onClear: () => void;
  onHold: () => void;
  onPay: () => void;
  onPickCustomer: () => void;
  disabled?: boolean;
}) {
  const [discountDraft, setDiscountDraft] = React.useState(orderDiscount ? String(orderDiscount) : "");

  React.useEffect(() => {
    setDiscountDraft(orderDiscount ? String(orderDiscount) : "");
  }, [orderDiscount]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
        <div className="flex items-center gap-2">
          <ShoppingCart className="size-4 text-muted-foreground" aria-hidden />
          <h3 className="text-sm font-semibold">Current sale</h3>
          <Badge variant="secondary" className="tabular-nums">
            {totals.itemCount}
          </Badge>
        </div>
        {lines.length > 0 ? (
          <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" onClick={onClear} aria-label="Clear cart">
            <X className="size-4" aria-hidden />
          </Button>
        ) : null}
      </div>

      <button
        type="button"
        onClick={onPickCustomer}
        className="flex items-center gap-2 border-b border-border px-3 py-2.5 text-left transition-colors hover:bg-accent/50"
      >
        <UserRound className="size-4 text-muted-foreground" aria-hidden />
        <span className={cn("min-w-0 flex-1 truncate text-sm", !customerName && "text-muted-foreground")}>
          {customerName ?? "Walk-in customer · tap to attach an account"}
        </span>
        <span className="text-xs text-primary">Change</span>
      </button>

      <div className="pos-pane flex-1 overflow-y-auto">
        {lines.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
              <ShoppingCart className="size-5" aria-hidden />
            </span>
            <p className="text-sm font-medium">The cart is empty</p>
            <p className="text-xs text-muted-foreground">Scan a barcode or tap a product to begin.</p>
          </div>
        ) : (
          <ul className="divide-y divide-border/70">
            {lines.map((line) => (
              <li key={line.key} className="space-y-2 px-3 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium">{line.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {line.sku ?? "Service"}
                      {line.kind === "service" && line.pages
                        ? ` · ${line.pages} page${line.pages === 1 ? "" : "s"} × ${line.copies ?? 1} · ${line.colourMode === "colour" ? "colour" : "B&W"}`
                        : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: "remove", key: line.key })}
                    className="rounded-sm p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Remove ${line.name}`}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center rounded-md border border-border">
                    <button
                      type="button"
                      onClick={() => dispatch({ type: "decrement", key: line.key })}
                      className="grid size-7 place-items-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      aria-label="Decrease quantity"
                    >
                      <Minus className="size-3.5" aria-hidden />
                    </button>
                    <input
                      value={line.quantity}
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        if (Number.isFinite(next)) dispatch({ type: "set-quantity", key: line.key, quantity: next });
                      }}
                      inputMode="decimal"
                      className="w-10 border-x border-border bg-transparent py-1 text-center text-xs tabular-nums outline-none"
                      aria-label="Quantity"
                    />
                    <button
                      type="button"
                      onClick={() => dispatch({ type: "increment", key: line.key })}
                      className="grid size-7 place-items-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      aria-label="Increase quantity"
                    >
                      <Plus className="size-3.5" aria-hidden />
                    </button>
                  </div>

                  <div className="text-right">
                    <p className="text-sm font-semibold tabular-nums">{formatMoney(lineTotal(line))}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {formatMoney(line.unitPrice)} each
                      {line.discount > 0 ? ` · −${formatMoney(line.discount)}` : ""}
                    </p>
                  </div>
                </div>

                {line.trackStock && line.stockAvailable !== undefined && line.quantity > line.stockAvailable ? (
                  <p className="text-[11px] text-destructive">
                    Only {line.stockAvailable} in stock — the server will reject this line.
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2.5 border-t border-border p-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">Subtotal</span>
          <span className="tabular-nums">{formatMoney(totals.subtotal)}</span>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">Discount</span>
          <Input
            value={discountDraft}
            onChange={(event) => {
              setDiscountDraft(event.target.value);
              const value = Number(event.target.value);
              dispatch({ type: "set-order-discount", amount: Number.isFinite(value) ? value : 0 });
            }}
            inputMode="decimal"
            placeholder="0.00"
            className="h-7 w-24 text-right text-xs tabular-nums"
            aria-label="Order discount in shillings"
          />
        </div>

        <Separator />

        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium">Total</span>
          <span className="text-xl font-semibold tabular-nums">{formatMoney(totals.total)}</span>
        </div>
        <p className="text-[10px] text-muted-foreground">
          Tax is disabled for this business. The final amount is recomputed on the server.
        </p>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={onHold} disabled={disabled || lines.length === 0}>
            <Pause className="size-4" aria-hidden />
            Hold
          </Button>
          <Button size="sm" onClick={onPay} disabled={disabled || lines.length === 0}>
            Charge {formatMoney(totals.total)}
          </Button>
        </div>
      </div>
    </div>
  );
}
