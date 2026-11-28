"use client";

import * as React from "react";
import { Plus, Truck } from "lucide-react";
import { formatMoney } from "@sensei/shared";
import { useCreateSupplier, useSuppliers } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Money } from "@/components/shared/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function SuppliersView() {
  const { can } = useSession();
  const [search, setSearch] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const { data, isLoading, isError, error, refetch } = useSuppliers();

  const suppliers = React.useMemo(() => {
    const list = data?.suppliers ?? [];
    if (!search) return list;
    const term = search.toLowerCase();
    return list.filter(
      (supplier) =>
        supplier.name.toLowerCase().includes(term) ||
        (supplier.phone ?? "").includes(term) ||
        (supplier.contact_name ?? "").toLowerCase().includes(term)
    );
  }, [data?.suppliers, search]);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Suppliers"
        description="Who you buy stock from, their terms and what you currently owe them."
        actions={
          can("suppliers.write") ? (
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus className="size-4" aria-hidden />
              New supplier
            </Button>
          ) : null
        }
      >
        <Card className="flex items-center gap-3 p-3">
          <SearchInput value={search} onChange={setSearch} placeholder="Search suppliers…" className="sm:max-w-xs" />
          <Badge variant="outline" className="ml-auto tabular-nums">
            {suppliers.length} suppliers
          </Badge>
        </Card>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={5} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Suppliers could not be loaded."} onRetry={() => void refetch()} />
      ) : suppliers.length === 0 ? (
        <EmptyState
          title="No suppliers yet"
          description="Add the businesses you buy paper, toner and equipment from to record purchases properly."
          icon={Truck}
          action={
            can("suppliers.write") ? (
              <Button size="sm" onClick={() => setOpen(true)}>
                <Plus className="size-4" aria-hidden />
                Add a supplier
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Supplier</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Terms</TableHead>
                <TableHead className="text-right">Credit limit</TableHead>
                <TableHead className="text-right">Balance owed</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {suppliers.map((supplier) => (
                <TableRow key={supplier.id}>
                  <TableCell>
                    <p className="font-medium">{supplier.name}</p>
                    <p className="text-xs text-muted-foreground">{supplier.supplier_code}</p>
                  </TableCell>
                  <TableCell className="text-sm">
                    {supplier.contact_name ? <p>{supplier.contact_name}</p> : null}
                    <p className="text-xs text-muted-foreground">{supplier.phone ?? "—"}</p>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {supplier.payment_terms_days ? `Net ${supplier.payment_terms_days} days` : "On delivery"}
                  </TableCell>
                  <TableCell className="text-right"><Money value={supplier.credit_limit} muted /></TableCell>
                  <TableCell className="text-right">
                    <Money value={supplier.balance} className={Number(supplier.balance) > 0 ? "font-medium" : undefined} muted={Number(supplier.balance) === 0} />
                  </TableCell>
                  <TableCell>
                    <Badge variant={supplier.is_active ? "success" : "outline"}>{supplier.is_active ? "Active" : "Inactive"}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      <SupplierFormDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}

function SupplierFormDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const createSupplier = useCreateSupplier();
  const [form, setForm] = React.useState({
    name: "",
    contact_name: "",
    phone: "",
    email: "",
    address: "",
    payment_terms_days: "0",
    credit_limit: "0",
  });
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setForm({ name: "", contact_name: "", phone: "", email: "", address: "", payment_terms_days: "0", credit_limit: "0" });
      setError(null);
    }
  }, [open]);

  const code = React.useMemo(
    () => `SUP-${form.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase() || "NEW"}${Math.floor(Math.random() * 900 + 100)}`,
    [form.name]
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New supplier</DialogTitle>
          <DialogDescription>Payment terms drive when the balance shows as overdue.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="sup-name">Business name</Label>
            <Input id="sup-name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            <p className="text-xs text-muted-foreground">Supplier code: {code}</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sup-contact">Contact person</Label>
              <Input id="sup-contact" value={form.contact_name} onChange={(event) => setForm({ ...form, contact_name: event.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sup-phone">Phone</Label>
              <Input id="sup-phone" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} inputMode="tel" />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sup-email">Email (optional)</Label>
            <Input id="sup-email" type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sup-terms">Payment terms (days)</Label>
              <Input
                id="sup-terms"
                inputMode="numeric"
                value={form.payment_terms_days}
                onChange={(event) => setForm({ ...form, payment_terms_days: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sup-limit">Credit limit</Label>
              <Input
                id="sup-limit"
                inputMode="decimal"
                value={form.credit_limit}
                onChange={(event) => setForm({ ...form, credit_limit: event.target.value })}
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={createSupplier.isPending}>
            Cancel
          </Button>
          <Button
            disabled={createSupplier.isPending || form.name.trim().length < 2}
            onClick={() => {
              setError(null);
              void createSupplier
                .mutateAsync({
                  supplier_code: code,
                  name: form.name.trim(),
                  contact_name: form.contact_name.trim() || undefined,
                  phone: form.phone.trim() || undefined,
                  email: form.email.trim() || undefined,
                  address: form.address.trim() || undefined,
                  payment_terms_days: Number(form.payment_terms_days || 0),
                  credit_limit: Number(form.credit_limit || 0),
                  is_active: true,
                })
                .then(() => onOpenChange(false))
                .catch((mutationError: unknown) =>
                  setError(mutationError instanceof Error ? mutationError.message : "The supplier could not be saved")
                );
            }}
          >
            Save supplier
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
