"use client";

import * as React from "react";
import { ArrowDownToLine, ArrowUpFromLine, ClipboardList, PackageSearch, ScrollText } from "lucide-react";
import { formatDateTime, formatQuantity, STOCK_MOVEMENT_LABELS, type StockMovementType } from "@sensei/shared";
import { useProducts, useStockMovements } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { StockBadge } from "@/components/shared/status-badge";
import { Money, Quantity } from "@/components/shared/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StockMovementDialog } from "@/components/inventory/stock-movement-dialog";

export function InventoryView() {
  const { can } = useSession();
  const [search, setSearch] = React.useState("");
  const [dialog, setDialog] = React.useState<"in" | "out" | "adjust" | null>(null);

  const lowStock = useProducts({ status: "low_stock", page_size: 8 });
  const outOfStock = useProducts({ status: "out_of_stock", page_size: 8 });
  const catalogue = useProducts({ search: search || undefined, page_size: 40 });
  const movements = useStockMovements({ limit: 60 });

  const canWrite = can("inventory.write");

  const lowValue = (lowStock.data?.data ?? []).reduce(
    (sum, product) => sum + Number(product.stock_quantity) * Number(product.cost_price),
    0
  );

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Inventory"
        description="Every stock change is a ledger entry. Balances cannot be edited directly, so the numbers always reconcile."
        actions={
          canWrite ? (
            <>
              <Button size="sm" variant="outline" onClick={() => setDialog("adjust")}>
                <ClipboardList className="size-4" aria-hidden />
                Stock count
              </Button>
              <Button size="sm" variant="outline" onClick={() => setDialog("out")}>
                <ArrowUpFromLine className="size-4" aria-hidden />
                Stock out
              </Button>
              <Button size="sm" onClick={() => setDialog("in")}>
                <ArrowDownToLine className="size-4" aria-hidden />
                Receive stock
              </Button>
            </>
          ) : null
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Low stock items"
          value={lowStock.data?.pagination.total ?? 0}
          hint={lowValue > 0 ? `≈ ${formatQuantity(0)} · value at cost` : "At or below reorder level"}
          icon={PackageSearch}
          tone="warning"
        />
        <StatCard label="Out of stock" value={outOfStock.data?.pagination.total ?? 0} hint="Cannot be sold" icon={PackageSearch} tone="destructive" />
        <StatCard label="Catalogue" value={catalogue.data?.pagination.total ?? 0} hint="Active products" icon={ScrollText} />
        <StatCard label="Ledger entries" value={movements.data?.movements.length ?? 0} hint="Most recent 60 movements" icon={ClipboardList} />
      </div>

      <Tabs defaultValue="alerts">
        <TabsList>
          <TabsTrigger value="alerts">Needs attention</TabsTrigger>
          <TabsTrigger value="catalogue">Catalogue</TabsTrigger>
          <TabsTrigger value="ledger">Stock ledger</TabsTrigger>
        </TabsList>

        <TabsContent value="alerts" className="mt-4 space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Low stock</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {lowStock.isLoading ? (
                  <LoadingState rows={3} />
                ) : (lowStock.data?.data ?? []).length === 0 ? (
                  <EmptyState title="Everything is well stocked" className="border-0 py-8" icon={PackageSearch} />
                ) : (
                  <ul className="divide-y divide-border/70">
                    {(lowStock.data?.data ?? []).map((product) => (
                      <li key={product.id} className="flex items-center justify-between gap-3 py-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{product.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {product.sku} · reorder at {formatQuantity(product.reorder_level)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant="warning">
                            <Quantity value={product.stock_quantity} /> left
                          </Badge>
                          {canWrite ? (
                            <Button size="sm" variant="outline" onClick={() => setDialog("in")}>
                              Receive
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Out of stock</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {outOfStock.isLoading ? (
                  <LoadingState rows={3} />
                ) : (outOfStock.data?.data ?? []).length === 0 ? (
                  <EmptyState title="Nothing is out of stock" className="border-0 py-8" icon={PackageSearch} />
                ) : (
                  <ul className="divide-y divide-border/70">
                    {(outOfStock.data?.data ?? []).map((product) => (
                      <li key={product.id} className="flex items-center justify-between gap-3 py-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{product.name}</p>
                          <p className="text-xs text-muted-foreground">{product.sku}</p>
                        </div>
                        <Badge variant="destructive">Sold out</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="catalogue" className="mt-4 space-y-3">
          <SearchInput value={search} onChange={setSearch} placeholder="Search the catalogue…" className="max-w-sm" />
          <Card>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">On hand</TableHead>
                  <TableHead className="text-right">Reserved</TableHead>
                  <TableHead className="text-right">Cost value</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(catalogue.data?.data ?? []).map((product) => (
                  <TableRow key={product.id}>
                    <TableCell>
                      <p className="font-medium">{product.name}</p>
                      <p className="text-xs uppercase text-muted-foreground">{product.sku}</p>
                    </TableCell>
                    <TableCell className="text-right"><Quantity value={product.stock_quantity} /></TableCell>
                    <TableCell className="text-right text-muted-foreground"><Quantity value={product.reserved_quantity} /></TableCell>
                    <TableCell className="text-right">
                      <Money value={Number(product.stock_quantity) * Number(product.cost_price)} />
                    </TableCell>
                    <TableCell><StockBadge status={product.stock_status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </TabsContent>

        <TabsContent value="ledger" className="mt-4">
          <Card>
            {movements.isLoading ? (
              <div className="p-4"><LoadingState rows={5} /></div>
            ) : movements.isError ? (
              <ErrorState
                message={movements.error instanceof Error ? movements.error.message : "The ledger could not be loaded."}
                onRetry={() => void movements.refetch()}
              />
            ) : (movements.data?.movements ?? []).length === 0 ? (
              <EmptyState title="No stock movements yet" description="Receive stock or record a count to create the first entry." />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Product</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Change</TableHead>
                    <TableHead className="text-right">Balance</TableHead>
                    <TableHead>Reason</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(movements.data?.movements ?? []).map((movement) => {
                    const delta = Number(movement.quantity_delta);
                    return (
                      <TableRow key={movement.movement_id}>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {formatDateTime(movement.created_at)}
                        </TableCell>
                        <TableCell>
                          <p className="text-sm font-medium">{movement.product_name}</p>
                          <p className="text-xs uppercase text-muted-foreground">{movement.sku}</p>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="whitespace-nowrap text-[10px]">
                            {STOCK_MOVEMENT_LABELS[movement.movement_type as StockMovementType] ??
                              String(movement.movement_type).replace(/_/g, " ")}
                          </Badge>
                        </TableCell>
                        <TableCell className={`text-right font-medium ${delta >= 0 ? "text-success" : "text-destructive"}`}>
                          {delta > 0 ? "+" : ""}
                          {formatQuantity(delta)}
                        </TableCell>
                        <TableCell className="text-right"><Quantity value={movement.quantity_after} /></TableCell>
                        <TableCell className="max-w-52 truncate text-xs text-muted-foreground">{movement.reason ?? "—"}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      <StockMovementDialog mode={dialog} onOpenChange={(open) => setDialog(open ? dialog : null)} />
    </div>
  );
}
