"use client";

import * as React from "react";
import { HardDrive, Wrench } from "lucide-react";
import { formatDate, formatMoney } from "@sensei/shared";
import { useAssets } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { DataPagination } from "@/components/shared/data-pagination";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Money } from "@/components/shared/money";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const STATUS_VARIANT: Record<string, "success" | "warning" | "destructive" | "outline"> = {
  active: "success",
  in_repair: "warning",
  retired: "outline",
  lost: "destructive",
  disposed: "outline",
};

export function AssetsView() {
  const [category, setCategory] = React.useState("all");
  const [status, setStatus] = React.useState("all");
  const [page, setPage] = React.useState(1);

  const { data, isLoading, isError, error, refetch } = useAssets({ category, status, page, page_size: 25 });

  React.useEffect(() => {
    setPage(1);
  }, [category, status]);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Equipment" description="Computers, printers, furniture and repairs. Depreciation and repair spend stay on the asset record.">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className="h-9 w-[170px]">
              <SelectValue placeholder="Category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              <SelectItem value="computer">Computers</SelectItem>
              <SelectItem value="printer">Printers</SelectItem>
              <SelectItem value="network">Network</SelectItem>
              <SelectItem value="furniture">Furniture</SelectItem>
              <SelectItem value="power">Power</SelectItem>
              <SelectItem value="other">Other</SelectItem>
            </SelectContent>
          </Select>

          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="h-9 w-[150px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="in_repair">In repair</SelectItem>
              <SelectItem value="retired">Retired</SelectItem>
              <SelectItem value="lost">Lost</SelectItem>
              <SelectItem value="disposed">Disposed</SelectItem>
            </SelectContent>
          </Select>

          <Badge variant="outline" className="ml-auto tabular-nums">
            {data?.pagination.total ?? 0} assets
          </Badge>
        </div>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={5} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Assets could not be loaded."} onRetry={() => void refetch()} />
      ) : (data?.data ?? []).length === 0 ? (
        <EmptyState title="No equipment recorded" description="Add the machines in the cafe so maintenance and warranty dates are tracked." icon={HardDrive} />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Asset</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Warranty</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="text-right">Repairs</TableHead>
                <TableHead>Condition</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.data ?? []).map((asset) => {
                const warrantySoon =
                  asset.warranty_expiry &&
                  new Date(asset.warranty_expiry).getTime() - Date.now() < 1000 * 60 * 60 * 24 * 60;

                return (
                  <TableRow key={asset.id}>
                    <TableCell>
                      <p className="font-medium">{asset.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {asset.asset_number}
                        {asset.serial_number ? ` · ${asset.serial_number}` : ""}
                      </p>
                    </TableCell>
                    <TableCell className="text-sm capitalize">{asset.category.replace(/_/g, " ")}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">—</TableCell>
                    <TableCell className="text-xs">
                      {asset.warranty_expiry ? (
                        <span className={warrantySoon ? "text-warning" : "text-muted-foreground"}>{formatDate(asset.warranty_expiry)}</span>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="text-right"><Money value={asset.purchase_cost} /></TableCell>
                    <TableCell className="text-right">
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Wrench className="size-3 text-muted-foreground" aria-hidden />
                        <Money value={asset.total_repair_cost} />
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge variant={asset.condition === "faulty" ? "destructive" : asset.condition === "poor" ? "warning" : "outline"} className="capitalize">
                        {asset.condition}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[asset.status] ?? "outline"} className="capitalize">
                        {asset.status.replace(/_/g, " ")}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <div className="border-t border-border px-4">
            <DataPagination page={page} pageSize={25} total={data?.pagination.total ?? 0} onPageChange={setPage} />
          </div>
        </Card>
      )}
    </div>
  );
}
