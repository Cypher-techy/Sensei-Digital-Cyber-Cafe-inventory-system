"use client";

import * as React from "react";
import { Loader2, Package, Printer, ScanLine, Wifi } from "lucide-react";
import { formatMoney, formatQuantity } from "@sensei/shared";
import { useProducts, useServices, type ProductRow } from "@/hooks/use-api";
import { SearchInput } from "@/components/shared/search-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import type { CartLine } from "@/components/pos/cart-store";

type Tab = "products" | "services";

const SERVICE_ICONS: Record<string, typeof Wifi> = {
  printing: Printer,
  internet: Wifi,
  default: Wifi,
};

export function ProductGrid({ onAdd }: { onAdd: (line: Omit<CartLine, "key">) => void }) {
  const [tab, setTab] = React.useState<Tab>("products");
  const [search, setSearch] = React.useState("");
  const [categoryId, setCategoryId] = React.useState<string | undefined>();

  const { data: productPage, isLoading: productsLoading } = useProducts(
    { search: search || undefined, category_id: categoryId, page_size: 48, status: "in_stock" },
    { enabled: tab === "products" }
  );
  const { data: servicesData, isLoading: servicesLoading } = useServices();
  const { data: allProducts } = useProducts(
    { search: search || undefined, page_size: 48, status: "all" },
    { enabled: tab === "products" && search.length > 0 }
  );

  const products: ProductRow[] = React.useMemo(() => {
    const base = productPage?.data ?? [];
    const extra = (allProducts?.data ?? []).filter((item) => !base.some((row) => row.id === item.id));
    return [...base, ...extra];
  }, [productPage?.data, allProducts?.data]);

  const services = React.useMemo(() => {
    const list = servicesData?.services ?? [];
    if (!search) return list.filter((service) => service.is_active && service.is_sellable);
    const term = search.toLowerCase();
    return list.filter(
      (service) => service.is_active && service.is_sellable && service.name.toLowerCase().includes(term)
    );
  }, [servicesData?.services, search]);

  function addProduct(product: ProductRow) {
    const available = Number(product.available_quantity ?? product.stock_quantity ?? 0);
    if (product.track_stock && available <= 0) return;

    onAdd({
      kind: "product",
      productId: product.id,
      name: product.name,
      sku: product.sku,
      unitPrice: Number(product.retail_price ?? 0),
      quantity: 1,
      discount: 0,
      stockAvailable: available,
      trackStock: product.track_stock,
    });
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-3 border-b border-border p-3 sm:p-4">
        <div className="flex items-center gap-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={tab === "products" ? "Search products or scan a barcode…" : "Search services…"}
            className="flex-1"
          />
          <Button variant="outline" size="icon" aria-label="Barcode scanner" disabled title="Use a USB scanner — it types into the search box">
            <ScanLine className="size-4" aria-hidden />
          </Button>
        </div>

        <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
          <TabsList className="h-8">
            <TabsTrigger value="products" className="text-xs">
              <Package className="mr-1.5 size-3.5" aria-hidden />
              Products
            </TabsTrigger>
            <TabsTrigger value="services" className="text-xs">
              <Printer className="mr-1.5 size-3.5" aria-hidden />
              Services
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div className="pos-pane flex-1 overflow-y-auto p-3 sm:p-4">
        {tab === "products" ? (
          productsLoading ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 8 }).map((_, index) => (
                <div key={index} className="h-24 animate-pulse rounded-lg bg-muted" />
              ))}
            </div>
          ) : products.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <Package className="size-7 text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium">No products match</p>
              <p className="max-w-xs text-xs text-muted-foreground">
                {search ? "Try a different search term or barcode." : "Add products to the catalogue to start selling."}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
              {products.map((product) => {
                const available = Number(product.available_quantity ?? product.stock_quantity ?? 0);
                const out = product.track_stock && available <= 0;
                const low = product.track_stock && !out && available <= Number(product.reorder_level ?? 0);

                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => addProduct(product)}
                    disabled={out}
                    className={cn(
                      "flex h-24 flex-col justify-between rounded-lg border border-border bg-card p-2.5 text-left transition-all",
                      out
                        ? "cursor-not-allowed opacity-55"
                        : "hover:border-primary/50 hover:shadow-sm active:scale-[0.985]"
                    )}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="line-clamp-2 text-[13px] font-medium leading-tight">{product.name}</p>
                      <p className="truncate text-[10px] uppercase tracking-wide text-muted-foreground">{product.sku}</p>
                    </div>
                    <div className="flex items-end justify-between gap-1">
                      <span className="text-sm font-semibold tabular-nums">{formatMoney(Number(product.retail_price))}</span>
                      {product.track_stock ? (
                        <Badge variant={out ? "destructive" : low ? "warning" : "secondary"} className="text-[10px]">
                          {out ? "Empty" : formatQuantity(available)}
                        </Badge>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          )
        ) : servicesLoading ? (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-24 animate-pulse rounded-lg bg-muted" />
            ))}
          </div>
        ) : services.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <Printer className="size-7 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">No services configured</p>
            <p className="max-w-xs text-xs text-muted-foreground">
              Ask a manager to add printing, internet or cyber services to the catalogue.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {services.map((service) => {
              const Icon = SERVICE_ICONS[service.pricing_method] ?? SERVICE_ICONS.default ?? Wifi;
              return (
                <button
                  key={service.id}
                  type="button"
                  onClick={() =>
                    onAdd({
                      kind: "service",
                      serviceId: service.id,
                      name: service.name,
                      sku: service.service_code,
                      unitPrice: Number(service.unit_price ?? 0),
                      quantity: 1,
                      discount: 0,
                      pages: service.supports_print_options ? 1 : undefined,
                      copies: service.supports_print_options ? 1 : undefined,
                      colourMode: service.supports_print_options ? "black_white" : undefined,
                      duplex: false,
                    })
                  }
                  className="flex min-h-[86px] flex-col justify-between rounded-lg border border-border bg-card p-2.5 text-left transition-all hover:border-primary/50 hover:shadow-sm active:scale-[0.985]"
                >
                  <div className="flex items-start gap-2">
                    <span className="grid size-7 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                      <Icon className="size-3.5" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="line-clamp-2 text-[13px] font-medium leading-tight">{service.name}</p>
                      <p className="truncate text-[10px] uppercase tracking-wide text-muted-foreground">
                        {service.pricing_method?.replace(/_/g, " ") ?? "per job"}
                      </p>
                    </div>
                  </div>
                  <p className="text-sm font-semibold tabular-nums">{formatMoney(Number(service.unit_price))}</p>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {productsLoading && tab === "products" ? (
        <div className="flex items-center justify-center gap-2 border-t border-border p-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          Loading catalogue…
        </div>
      ) : null}
    </div>
  );
}
