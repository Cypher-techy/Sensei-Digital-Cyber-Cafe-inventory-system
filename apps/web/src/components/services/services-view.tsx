"use client";

import * as React from "react";
import { Printer, Wifi } from "lucide-react";
import { formatMoney, PRICING_METHOD_LABELS, type PricingMethod } from "@sensei/shared";
import { useServices } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Money } from "@/components/shared/money";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function ServicesView() {
  const [search, setSearch] = React.useState("");
  const { data, isLoading, isError, error, refetch } = useServices();

  const services = React.useMemo(() => {
    const list = data?.services ?? [];
    if (!search) return list;
    const term = search.toLowerCase();
    return list.filter((service) => service.name.toLowerCase().includes(term) || service.service_code.toLowerCase().includes(term));
  }, [data?.services, search]);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Services"
        description="Printing, typing, scans, internet sessions and any other billed work. Prices here are the ones the POS uses."
      >
        <div className="flex items-center gap-3">
          <SearchInput value={search} onChange={setSearch} placeholder="Search services…" className="max-w-xs" />
          <Badge variant="outline" className="ml-auto tabular-nums">
            {services.length} services
          </Badge>
        </div>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={5} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Services could not be loaded."} onRetry={() => void refetch()} />
      ) : services.length === 0 ? (
        <EmptyState
          title="No services configured"
          description="Run the seed migration or add services from Settings to start billing printing and internet work."
          icon={Printer}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {services.map((service) => (
            <Card key={service.id}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="text-sm">{service.name}</CardTitle>
                  <Badge variant={service.is_active ? "success" : "outline"}>{service.is_active ? "Active" : "Inactive"}</Badge>
                </div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">{service.service_code}</p>
              </CardHeader>
              <CardContent className="space-y-2 pt-0 text-sm">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs text-muted-foreground">Base price</span>
                  <Money value={service.unit_price} className="font-semibold" />
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-xs text-muted-foreground">Pricing</span>
                  <span className="text-xs">{PRICING_METHOD_LABELS[service.pricing_method as PricingMethod] ?? service.pricing_method}</span>
                </div>
                {Number(service.minimum_charge) > 0 ? (
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs text-muted-foreground">Minimum charge</span>
                    <Money value={service.minimum_charge} className="text-xs" />
                  </div>
                ) : null}
                {service.supports_print_options ? (
                  <div className="space-y-1 rounded-md bg-muted/60 p-2 text-xs">
                    <p className="flex items-center justify-between">
                      <span className="text-muted-foreground">B&amp;W per page</span>
                      <Money value={service.bw_price ?? 0} />
                    </p>
                    <p className="flex items-center justify-between">
                      <span className="text-muted-foreground">Colour per page</span>
                      <Money value={service.color_price ?? 0} />
                    </p>
                  </div>
                ) : null}
                {service.estimated_minutes ? (
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Wifi className="size-3" aria-hidden />
                    Typically {service.estimated_minutes} min
                  </p>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
