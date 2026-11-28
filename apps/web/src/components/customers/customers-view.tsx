"use client";

import * as React from "react";
import { CreditCard, Plus, UserPlus, Users } from "lucide-react";
import { formatDate, formatMoney } from "@sensei/shared";
import { useCreateCustomer, useCustomers } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { DataPagination } from "@/components/shared/data-pagination";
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
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

export function CustomersView() {
  const { can } = useSession();
  const [search, setSearch] = React.useState("");
  const [scope, setScope] = React.useState<"all" | "credit">("all");
  const [page, setPage] = React.useState(1);
  const [open, setOpen] = React.useState(false);

  const { data, isLoading, isError, error, refetch } = useCustomers({
    search: search || undefined,
    has_credit: scope === "credit" ? true : undefined,
    page,
    page_size: 25,
  });

  React.useEffect(() => {
    setPage(1);
  }, [search, scope]);

  const outstanding = (data?.data ?? []).reduce((sum, customer) => sum + Number(customer.outstanding_balance ?? 0), 0);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Customers"
        description="Accounts, credit limits and outstanding balances. Credit sales become receivables the moment they are checked out."
        actions={
          can("customers.write") ? (
            <Button size="sm" onClick={() => setOpen(true)}>
              <UserPlus className="size-4" aria-hidden />
              New customer
            </Button>
          ) : null
        }
      >
        <Card className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder="Search name, phone or code…" className="sm:max-w-xs" />
          <Tabs value={scope} onValueChange={(value) => setScope(value as typeof scope)}>
            <TabsList className="h-8">
              <TabsTrigger value="all" className="text-xs">
                All customers
              </TabsTrigger>
              <TabsTrigger value="credit" className="text-xs">
                Credit accounts
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <Badge variant="outline" className="tabular-nums sm:ml-auto">
            {data?.pagination.total ?? 0} customers
          </Badge>
          {outstanding > 0 ? (
            <Badge variant="warning" className="tabular-nums">
              {formatMoney(outstanding)} outstanding on this page
            </Badge>
          ) : null}
        </Card>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={6} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Customers could not be loaded."} onRetry={() => void refetch()} />
      ) : (data?.data ?? []).length === 0 ? (
        <EmptyState
          title="No customers yet"
          description="Walk-in sales do not need an account, but a customer profile lets you track credit and history."
          icon={Users}
          action={
            can("customers.write") ? (
              <Button size="sm" onClick={() => setOpen(true)}>
                <Plus className="size-4" aria-hidden />
                Add a customer
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Credit</TableHead>
                <TableHead className="text-right">Limit</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead>Added</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.data ?? []).map((customer) => {
                const balance = Number(customer.outstanding_balance ?? 0);
                const limit = Number(customer.credit_limit ?? 0);
                const nearLimit = limit > 0 && balance >= limit * 0.8;

                return (
                  <TableRow key={customer.id}>
                    <TableCell>
                      <p className="font-medium">{customer.full_name ?? "Unnamed"}</p>
                      <p className="text-xs text-muted-foreground">{customer.customer_code}</p>
                    </TableCell>
                    <TableCell className="text-sm">{customer.phone ?? "—"}</TableCell>
                    <TableCell>
                      {customer.credit_enabled ? (
                        <Badge variant={nearLimit ? "warning" : "success"}>
                          <CreditCard className="mr-1 size-3" aria-hidden />
                          Credit
                        </Badge>
                      ) : (
                        <Badge variant="outline">Cash only</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right"><Money value={limit} muted={limit === 0} /></TableCell>
                    <TableCell className="text-right">
                      <Money value={balance} className={balance > 0 ? "font-medium text-warning" : undefined} muted={balance === 0} />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{formatDate(customer.created_at)}</TableCell>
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

      <CustomerFormDialog open={open} onOpenChange={setOpen} canGrantCredit={can("sales.refund")} />
    </div>
  );
}

function CustomerFormDialog({
  open,
  onOpenChange,
  canGrantCredit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canGrantCredit: boolean;
}) {
  const createCustomer = useCreateCustomer();
  const [fullName, setFullName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [company, setCompany] = React.useState("");
  const [creditEnabled, setCreditEnabled] = React.useState(false);
  const [creditLimit, setCreditLimit] = React.useState("0");
  const [notes, setNotes] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setFullName("");
      setPhone("");
      setEmail("");
      setCompany("");
      setCreditEnabled(false);
      setCreditLimit("0");
      setNotes("");
      setError(null);
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New customer</DialogTitle>
          <DialogDescription>
            Credit accounts are for trusted regulars. Limits are enforced at checkout by the server.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="cust-name">Full name</Label>
            <Input id="cust-name" value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="Jane Wanjiku" />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cust-phone">Phone</Label>
              <Input id="cust-phone" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="07XX XXX XXX" inputMode="tel" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cust-email">Email (optional)</Label>
              <Input id="cust-email" value={email} onChange={(event) => setEmail(event.target.value)} type="email" />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cust-company">Company (optional)</Label>
            <Input id="cust-company" value={company} onChange={(event) => setCompany(event.target.value)} />
          </div>

          {canGrantCredit ? (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>Allow credit purchases</span>
                <Switch checked={creditEnabled} onCheckedChange={setCreditEnabled} />
              </label>
              {creditEnabled ? (
                <div className="space-y-1.5">
                  <Label htmlFor="cust-limit" className="text-xs">
                    Credit limit (KES)
                  </Label>
                  <Input id="cust-limit" value={creditLimit} onChange={(event) => setCreditLimit(event.target.value)} inputMode="decimal" />
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="cust-notes">Notes (optional)</Label>
            <Textarea id="cust-notes" rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={createCustomer.isPending}>
            Cancel
          </Button>
          <Button
            disabled={createCustomer.isPending || fullName.trim().length < 2}
            onClick={() => {
              setError(null);
              void createCustomer
                .mutateAsync({
                  full_name: fullName.trim(),
                  phone: phone.trim() || undefined,
                  email: email.trim() || undefined,
                  company_name: company.trim() || undefined,
                  credit_enabled: creditEnabled,
                  credit_limit: creditEnabled ? Number(creditLimit || 0) : 0,
                  discount_percent: 0,
                  notes: notes.trim() || undefined,
                })
                .then(() => onOpenChange(false))
                .catch((mutationError: unknown) =>
                  setError(mutationError instanceof Error ? mutationError.message : "The customer could not be saved")
                );
            }}
          >
            Save customer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
