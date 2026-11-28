"use client";

import * as React from "react";
import { Package, Plus, SlidersHorizontal } from "lucide-react";
import { formatMoney } from "@sensei/shared";
import { useCategories, useProducts } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { DataPagination } from "@/components/shared/data-pagination";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { StockBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Money, Quantity } from "@/components/shared/money";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ProductFormDialog } from "@/components/inventory/product-form-dialog";

export function ProductsView() {
  const { can } = useSession();
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState("all");
  const [categoryId, setCategoryId] = React.useState<string>("all");
  const [page, setPage] = React.useState(1);
  const [formOpen, setFormOpen] = React.useState(false);

  const { data: categories } = useCategories();
  const { data, isLoading, isError, error, refetch } = useProducts({
    search: search || undefined,
    status,
    category_id: categoryId === "all" ? undefined : categoryId,
    page,
    page_size: 25,
  });

  React.useEffect(() => {
    setPage(1);
  }, [search, status, categoryId]);

  const canWrite = can("catalogue.write");

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Products"
        description="Catalogue, retail pricing and barcodes. Stock levels are maintained through the inventory ledger."
        actions={
          canWrite ? (
            <Button size="sm" onClick={() => setFormOpen(true)}>
              <Plus className="size-4" aria-hidden />
              New product
            </Button>
          ) : null
        }
      >
        <Card className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder="Search by name, SKU or description…" className="sm:max-w-xs" />
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-9 w-[150px]">
                <SlidersHorizontal className="mr-1.5 size-3.5 text-muted-foreground" aria-hidden />
                <SelectValue placeholder="Stock status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All products</SelectItem>
                <SelectItem value="in_stock">In stock</SelectItem>
                <SelectItem value="low_stock">Low stock</SelectItem>
                <SelectItem value="out_of_stock">Out of stock</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
              </SelectContent>
            </Select>

            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger className="h-9 w-[170px]">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {(categories?.categories ?? []).map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Badge variant="outline" className="ml-auto tabular-nums">
              {data?.pagination.total ?? 0} products
            </Badge>
          </div>
        </Card>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={6} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Products could not be loaded."} onRetry={() => void refetch()} />
      ) : (data?.data ?? []).length === 0 ? (
        <EmptyState
          title="No products yet"
          description="Add your first product to start selling at the counter. Prices are per unit in Kenyan Shillings."
          icon={Package}
          action={
            canWrite ? (
              <Button size="sm" onClick={() => setFormOpen(true)}>
                <Plus className="size-4" aria-hidden />
                Add a product
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="text-right">Retail</TableHead>
                <TableHead className="text-right">Margin</TableHead>
                <TableHead className="text-right">Available</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.data ?? []).map((product) => {
                const cost = Number(product.cost_price ?? 0);
                const retail = Number(product.retail_price ?? 0);
                const margin = retail > 0 ? ((retail - cost) / retail) * 100 : 0;

                return (
                  <TableRow key={product.id}>
                    <TableCell>
                      <div className="min-w-0">
                        <p className="truncate font-medium">{product.name}</p>
                        <p className="text-xs uppercase tracking-wide text-muted-foreground">{product.sku}</p>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{product.category?.name ?? "—"}</TableCell>
                    <TableCell className="text-right"><Money value={cost} /></TableCell>
                    <TableCell className="text-right font-medium"><Money value={retail} /></TableCell>
                    <TableCell className="text-right">
                      <span className={margin < 10 ? "text-warning" : "text-muted-foreground"}>{margin.toFixed(0)}%</span>
                    </TableCell>
                    <TableCell className="text-right">
                      <Quantity value={product.available_quantity ?? product.stock_quantity} />
                      <span className="ml-1 text-xs text-muted-foreground">/ {Number(product.reorder_level)}</span>
                    </TableCell>
                    <TableCell>
                      <StockBadge status={product.stock_status} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          <div className="border-t border-border px-4">
            <DataPagination
              page={page}
              pageSize={25}
              total={data?.pagination.total ?? 0}
              onPageChange={setPage}
            />
          </div>
        </Card>
      )}

      <ProductFormDialog open={formOpen} onOpenChange={setFormOpen} />
    </div>
  );
}
