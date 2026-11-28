"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { formatQuantity } from "@sensei/shared";
import { useAdjustStock, useProducts, useStockIn, useStockOut } from "@/hooks/use-api";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";

type Mode = "in" | "out" | "adjust";

const COPY: Record<Mode, { title: string; description: string; submit: string }> = {
  in: {
    title: "Receive stock",
    description: "Records a stock-in movement. Use this for deliveries, returns or opening balances.",
    submit: "Record stock in",
  },
  out: {
    title: "Stock out",
    description: "Records an outbound movement for damage, transfers or corrections. A reason is required.",
    submit: "Record stock out",
  },
  adjust: {
    title: "Stock count",
    description: "Enter the physical count you made. The ledger records the difference and keeps an audit trail.",
    submit: "Apply stock count",
  },
};

export function StockMovementDialog({ mode, onOpenChange }: { mode: Mode | null; onOpenChange: (open: boolean) => void }) {
  const [productId, setProductId] = React.useState("");
  const [quantity, setQuantity] = React.useState("");
  const [unitCost, setUnitCost] = React.useState("");
  const [movementType, setMovementType] = React.useState("damage");
  const [reason, setReason] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const { data: products } = useProducts({ page_size: 100 });
  const stockIn = useStockIn();
  const stockOut = useStockOut();
  const adjust = useAdjustStock();

  const open = mode !== null;
  const activeMode: Mode = mode ?? "in";
  const copy = COPY[activeMode];

  React.useEffect(() => {
    if (open) {
      setProductId("");
      setQuantity("");
      setUnitCost("");
      setMovementType("damage");
      setReason("");
      setNotes("");
      setError(null);
    }
  }, [open, mode]);

  const selected = (products?.data ?? []).find((product) => product.id === productId);
  const pending = stockIn.isPending || stockOut.isPending || adjust.isPending;

  async function submit() {
    setError(null);
    if (!productId) return setError("Select a product");
    const value = Number(quantity);
    if (!Number.isFinite(value) || (activeMode !== "adjust" && value <= 0)) {
      return setError("Enter a valid quantity");
    }
    if (activeMode !== "in" && reason.trim().length < 3) {
      return setError("Give a short reason for this movement");
    }

    try {
      if (activeMode === "in") {
        await stockIn.mutateAsync({
          product_id: productId,
          quantity: value,
          unit_cost: unitCost ? Number(unitCost) : undefined,
          reason: reason.trim() || "Stock received",
          notes: notes.trim() || undefined,
        });
      } else if (activeMode === "out") {
        await stockOut.mutateAsync({
          product_id: productId,
          quantity: value,
          movement_type: movementType,
          reason: reason.trim(),
          notes: notes.trim() || undefined,
        });
      } else {
        await adjust.mutateAsync({ product_id: productId, counted_quantity: value, reason: reason.trim() || "Stock count" });
      }
      onOpenChange(false);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The movement could not be recorded");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label>Product</Label>
            <Select value={productId} onValueChange={setProductId}>
              <SelectTrigger>
                <SelectValue placeholder="Choose a product" />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {(products?.data ?? []).map((product) => (
                  <SelectItem key={product.id} value={product.id}>
                    {product.name} · {product.sku}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selected ? (
              <p className="text-xs text-muted-foreground">
                On hand now: <Badge variant="secondary">{formatQuantity(selected.stock_quantity)}</Badge>
              </p>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="quantity">{activeMode === "adjust" ? "Counted quantity" : "Quantity"}</Label>
              <Input
                id="quantity"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                inputMode="decimal"
                placeholder="0"
              />
            </div>

            {activeMode === "in" ? (
              <div className="space-y-1.5">
                <Label htmlFor="unit_cost">Unit cost (optional)</Label>
                <Input
                  id="unit_cost"
                  value={unitCost}
                  onChange={(event) => setUnitCost(event.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </div>
            ) : activeMode === "out" ? (
              <div className="space-y-1.5">
                <Label>Movement type</Label>
                <Select value={movementType} onValueChange={setMovementType}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="damage">Damaged / expired</SelectItem>
                    <SelectItem value="adjustment_out">Correction</SelectItem>
                    <SelectItem value="purchase_return">Return to supplier</SelectItem>
                    <SelectItem value="transfer_out">Transfer out</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="reason">{activeMode === "adjust" ? "Reason (optional)" : "Reason"}</Label>
            <Input
              id="reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={activeMode === "in" ? "Delivery from supplier" : "e.g. Water damage"}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="notes">Notes (optional)</Label>
            <Textarea id="notes" rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={pending}>
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            {copy.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
