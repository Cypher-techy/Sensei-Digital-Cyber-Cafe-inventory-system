"use client";

import * as React from "react";
import { ClipboardList, PackageCheck, Plus } from "lucide-react";
import { formatDate, formatMoney, formatQuantity } from "@sensei/shared";
import { useCreatePurchase, useProducts, usePurchases, useReceivePurchase, useSuppliers } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Money } from "@/components/shared/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

interface DraftLine {
  productId: string;
  quantity: string;
  unitCost: string;
}

export function PurchasesView() {
  const { can } = useSession();
  const [status, setStatus] = React.useState("all");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [receiving, setReceiving] = React.useState<{ id: string; poNumber: string; supplierId: string; lines: Array<{ productId: string; ordered: number; cost: number }> } | null>(null);

  const { data, isLoading, isError, error, refetch } = usePurchases({ status, page_size: 40 });

  const canWrite = can("purchases.write");

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Purchases"
        description="Orders you place with suppliers. Stock only increases when a goods receipt is posted — never when an order is created."
        actions={
          canWrite ? (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" aria-hidden />
              New order
            </Button>
          ) : null
        }
      >
        <Tabs value={status} onValueChange={setStatus}>
          <TabsList className="h-8">
            <TabsTrigger value="all" className="text-xs">All</TabsTrigger>
            <TabsTrigger value="submitted" className="text-xs">Submitted</TabsTrigger>
            <TabsTrigger value="partially_received" className="text-xs">Part received</TabsTrigger>
            <TabsTrigger value="received" className="text-xs">Received</TabsTrigger>
            <TabsTrigger value="cancelled" className="text-xs">Cancelled</TabsTrigger>
          </TabsList>
        </Tabs>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={5} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Purchase orders could not be loaded."} onRetry={() => void refetch()} />
      ) : (data?.data ?? []).length === 0 ? (
        <EmptyState
          title="No purchase orders"
          description="Create an order when you need to restock paper, toner or equipment."
          icon={ClipboardList}
          action={
            canWrite ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" aria-hidden />
                New order
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead>Ordered</TableHead>
                <TableHead>Expected</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.data ?? []).map((order) => {
                const rows = (order as unknown as { items?: Array<{ quantity_ordered: string; quantity_received: string }> }).items ?? [];
                const fullyReceived = rows.length > 0 && rows.every((row) => Number(row.quantity_received) >= Number(row.quantity_ordered));

                return (
                  <TableRow key={order.id}>
                    <TableCell className="font-medium">{order.po_number}</TableCell>
                    <TableCell className="text-sm">{order.supplier?.name ?? "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{formatDate(order.order_date)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {order.expected_date ? formatDate(order.expected_date) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{rows.length}</TableCell>
                    <TableCell className="text-right font-medium"><Money value={order.total} /></TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          order.status === "received" ? "success" : order.status === "cancelled" ? "destructive" : order.status === "partially_received" ? "warning" : "secondary"
                        }
                        className="capitalize"
                      >
                        {String(order.status).replace(/_/g, " ")}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {canWrite && order.status !== "received" && order.status !== "cancelled" && !fullyReceived ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setReceiving({
                              id: order.id,
                              poNumber: order.po_number,
                              supplierId: order.supplier_id,
                              lines: rows.map((row) => {
                                const typed = row as unknown as { product_id: string; quantity_ordered: string; quantity_received: string; unit_cost: string };
                                return {
                                  productId: typed.product_id,
                                  ordered: Number(typed.quantity_ordered) - Number(typed.quantity_received ?? 0),
                                  cost: Number(typed.unit_cost ?? 0),
                                };
                              }),
                            })
                          }
                        >
                          <PackageCheck className="size-3.5" aria-hidden />
                          Receive
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      <PurchaseOrderDialog open={createOpen} onOpenChange={setCreateOpen} />
      <ReceiveDialog order={receiving} onClose={() => setReceiving(null)} />
    </div>
  );
}

function PurchaseOrderDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data: suppliers } = useSuppliers();
  const { data: products } = useProducts({ page_size: 100 });
  const createPurchase = useCreatePurchase();

  const [supplierId, setSupplierId] = React.useState("");
  const [expectedDate, setExpectedDate] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [lines, setLines] = React.useState<DraftLine[]>([{ productId: "", quantity: "1", unitCost: "" }]);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setSupplierId("");
      setExpectedDate("");
      setNotes("");
      setLines([{ productId: "", quantity: "1", unitCost: "" }]);
      setError(null);
    }
  }, [open]);

  const total = lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unitCost || 0), 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>New purchase order</DialogTitle>
          <DialogDescription>Creating an order does not change stock. Post a goods receipt when the delivery arrives.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Supplier</Label>
              <Select value={supplierId} onValueChange={setSupplierId}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose a supplier" />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {(suppliers?.suppliers ?? []).map((supplier) => (
                    <SelectItem key={supplier.id} value={supplier.id}>
                      {supplier.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="po-expected">Expected delivery</Label>
              <Input id="po-expected" type="date" value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} />
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs">Lines</Label>
            {lines.map((line, index) => (
              <div key={index} className="grid grid-cols-[1fr_80px_100px_auto] items-center gap-2">
                <Select
                  value={line.productId}
                  onValueChange={(value) => {
                    const next = [...lines];
                    next[index] = { ...line, productId: value };
                    setLines(next);
                  }}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Product" />
                  </SelectTrigger>
                  <SelectContent className="max-h-64">
                    {(products?.data ?? []).map((product) => (
                      <SelectItem key={product.id} value={product.id}>
                        {product.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  className="h-9"
                  inputMode="decimal"
                  value={line.quantity}
                  aria-label="Quantity"
                  onChange={(event) => {
                    const next = [...lines];
                    next[index] = { ...line, quantity: event.target.value };
                    setLines(next);
                  }}
                />
                <Input
                  className="h-9"
                  inputMode="decimal"
                  placeholder="Unit cost"
                  value={line.unitCost}
                  aria-label="Unit cost"
                  onChange={(event) => {
                    const next = [...lines];
                    next[index] = { ...line, unitCost: event.target.value };
                    setLines(next);
                  }}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 text-muted-foreground"
                  aria-label="Remove line"
                  onClick={() => setLines(lines.filter((_, position) => position !== index))}
                  disabled={lines.length === 1}
                >
                  ×
                </Button>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setLines([...lines, { productId: "", quantity: "1", unitCost: "" }])}>
              <Plus className="size-3.5" aria-hidden />
              Add line
            </Button>
          </div>

          <div className="flex items-center justify-between rounded-lg bg-muted/60 px-3 py-2 text-sm">
            <span className="text-muted-foreground">Order total</span>
            <span className="font-semibold tabular-nums">{formatMoney(total)}</span>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="po-notes">Notes (optional)</Label>
            <Textarea id="po-notes" rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={createPurchase.isPending}>
            Cancel
          </Button>
          <Button
            disabled={createPurchase.isPending || !supplierId || lines.every((line) => !line.productId)}
            onClick={() => {
              setError(null);
              const items = lines
                .filter((line) => line.productId && Number(line.quantity) > 0)
                .map((line) => ({
                  product_id: line.productId,
                  quantity_ordered: Number(line.quantity),
                  unit_cost: Number(line.unitCost || 0),
                  discount_amount: 0,
                }));

              if (items.length === 0) {
                setError("Add at least one line with a product and quantity");
                return;
              }

              void createPurchase
                .mutateAsync({
                  supplier_id: supplierId,
                  expected_date: expectedDate || undefined,
                  notes: notes.trim() || undefined,
                  items,
                })
                .then(() => onOpenChange(false))
                .catch((mutationError: unknown) =>
                  setError(mutationError instanceof Error ? mutationError.message : "The order could not be created")
                );
            }}
          >
            Create order
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceiveDialog({
  order,
  onClose,
}: {
  order: { id: string; poNumber: string; supplierId: string; lines: Array<{ productId: string; ordered: number; cost: number }> } | null;
  onClose: () => void;
}) {
  const receivePurchase = useReceivePurchase();
  const [quantities, setQuantities] = React.useState<Record<string, string>>({});
  const [invoice, setInvoice] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (order) {
      setQuantities(Object.fromEntries(order.lines.map((line) => [line.productId, String(Math.max(line.ordered, 0))])));
      setInvoice("");
      setError(null);
    }
  }, [order]);

  if (!order) return null;

  return (
    <Dialog open={Boolean(order)} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Receive goods · {order.poNumber}</DialogTitle>
          <DialogDescription>
            Posting the receipt increases stock, updates the supplier balance and writes the accounting entry.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="grn-invoice">Supplier invoice number (optional)</Label>
            <Input id="grn-invoice" value={invoice} onChange={(event) => setInvoice(event.target.value)} />
          </div>

          <div className="space-y-2">
            {order.lines.map((line) => (
              <div key={line.productId} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">Outstanding: {formatQuantity(line.ordered)}</p>
                  <p className="text-xs text-muted-foreground">Unit cost {formatMoney(line.cost)}</p>
                </div>
                <Input
                  className="h-9 w-24 text-right"
                  inputMode="decimal"
                  value={quantities[line.productId] ?? ""}
                  aria-label="Quantity received"
                  onChange={(event) => setQuantities({ ...quantities, [line.productId]: event.target.value })}
                />
              </div>
            ))}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={receivePurchase.isPending}>
            Cancel
          </Button>
          <Button
            disabled={receivePurchase.isPending}
            onClick={() => {
              setError(null);
              const items = order.lines
                .filter((line) => Number(quantities[line.productId] ?? 0) > 0)
                .map((line) => ({
                  product_id: line.productId,
                  quantity_received: Number(quantities[line.productId]),
                  unit_cost: line.cost,
                }));

              if (items.length === 0) {
                setError("Enter at least one received quantity");
                return;
              }

              void receivePurchase
                .mutateAsync({
                  purchase_order_id: order.id,
                  supplier_id: order.supplierId,
                  invoice_number: invoice.trim() || undefined,
                  items,
                  post_immediately: true,
                })
                .then(() => onClose())
                .catch((mutationError: unknown) =>
                  setError(mutationError instanceof Error ? mutationError.message : "The receipt could not be posted")
                );
            }}
          >
            Post goods receipt
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
