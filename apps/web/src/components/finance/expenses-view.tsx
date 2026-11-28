"use client";

import * as React from "react";
import { Check, Plus, Wallet, X } from "lucide-react";
import { formatDate, formatMoney } from "@sensei/shared";
import { useCreateExpense, useExpenseCategories, useExpenses, useReviewExpense } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { DataPagination } from "@/components/shared/data-pagination";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { ExpenseStatusBadge, MethodBadge } from "@/components/shared/status-badge";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

export function ExpensesView() {
  const { can } = useSession();
  const [status, setStatus] = React.useState("all");
  const [page, setPage] = React.useState(1);
  const [open, setOpen] = React.useState(false);

  const { data, isLoading, isError, error, refetch } = useExpenses({ status, page, page_size: 25 });
  const review = useReviewExpense();

  React.useEffect(() => {
    setPage(1);
  }, [status]);

  const total = (data?.data ?? []).reduce((sum, expense) => sum + Number(expense.amount ?? 0), 0);
  const pendingCount = (data?.data ?? []).filter((expense) => expense.status === "pending_approval").length;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Expenses"
        description="Rent, internet, transport, supplies. Approved expenses post to the accounting ledger automatically."
        actions={
          can("expenses.write") ? (
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus className="size-4" aria-hidden />
              Record expense
            </Button>
          ) : null
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={status} onValueChange={setStatus}>
            <TabsList className="h-8">
              <TabsTrigger value="all" className="text-xs">All</TabsTrigger>
              <TabsTrigger value="pending_approval" className="text-xs">Pending</TabsTrigger>
              <TabsTrigger value="approved" className="text-xs">Approved</TabsTrigger>
              <TabsTrigger value="rejected" className="text-xs">Rejected</TabsTrigger>
            </TabsList>
          </Tabs>
          {pendingCount > 0 ? <Badge variant="warning">{pendingCount} awaiting approval</Badge> : null}
          <Badge variant="outline" className="ml-auto tabular-nums">{formatMoney(total)} on this page</Badge>
        </div>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={5} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Expenses could not be loaded."} onRetry={() => void refetch()} />
      ) : (data?.data ?? []).length === 0 ? (
        <EmptyState
          title="No expenses recorded"
          description="Record rent, utilities, transport and supplies so profit figures stay accurate."
          icon={Wallet}
          action={
            can("expenses.write") ? (
              <Button size="sm" onClick={() => setOpen(true)}>
                <Plus className="size-4" aria-hidden />
                Record an expense
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Method</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
                {can("expenses.approve") ? <TableHead /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.data ?? []).map((expense) => (
                <TableRow key={expense.id}>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDate(expense.expense_date)}</TableCell>
                  <TableCell>
                    <p className="text-sm font-medium">{expense.description}</p>
                    <p className="text-xs text-muted-foreground">{expense.expense_number}</p>
                  </TableCell>
                  <TableCell className="text-sm">{(expense as unknown as { category?: { name: string } }).category?.name ?? "—"}</TableCell>
                  <TableCell><MethodBadge method={expense.payment_method} /></TableCell>
                  <TableCell className="text-right font-medium"><Money value={expense.amount} /></TableCell>
                  <TableCell><ExpenseStatusBadge status={expense.status} /></TableCell>
                  {can("expenses.approve") ? (
                    <TableCell className="text-right">
                      {expense.status === "pending_approval" ? (
                        <div className="flex justify-end gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-7 text-success"
                            aria-label="Approve"
                            onClick={() => void review.mutateAsync({ id: expense.id, status: "approved" })}
                            disabled={review.isPending}
                          >
                            <Check className="size-4" aria-hidden />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-7 text-destructive"
                            aria-label="Reject"
                            onClick={() =>
                              void review.mutateAsync({ id: expense.id, status: "rejected", rejection_reason: "Rejected by approver" })
                            }
                            disabled={review.isPending}
                          >
                            <X className="size-4" aria-hidden />
                          </Button>
                        </div>
                      ) : null}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t border-border px-4">
            <DataPagination page={page} pageSize={25} total={data?.pagination.total ?? 0} onPageChange={setPage} />
          </div>
        </Card>
      )}

      <ExpenseDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}

function ExpenseDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data: categories } = useExpenseCategories();
  const createExpense = useCreateExpense();

  const [categoryId, setCategoryId] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [method, setMethod] = React.useState("cash");
  const [reference, setReference] = React.useState("");
  const [expenseDate, setExpenseDate] = React.useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setCategoryId("");
      setDescription("");
      setAmount("");
      setMethod("cash");
      setReference("");
      setExpenseDate(new Date().toISOString().slice(0, 10));
      setNotes("");
      setError(null);
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Record an expense</DialogTitle>
          <DialogDescription>
            Expenses above the approval threshold wait for a manager before posting to the ledger.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label>Category</Label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger>
                <SelectValue placeholder="Choose a category" />
              </SelectTrigger>
              <SelectContent>
                {(categories?.categories ?? []).map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="exp-desc">Description</Label>
            <Input id="exp-desc" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="e.g. August internet subscription" />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="exp-amount">Amount</Label>
              <Input id="exp-amount" value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exp-date">Date</Label>
              <Input id="exp-date" type="date" value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Paid by</Label>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="mpesa">M-Pesa</SelectItem>
                  <SelectItem value="card">Card</SelectItem>
                  <SelectItem value="bank_transfer">Bank transfer</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exp-ref">Reference (optional)</Label>
              <Input id="exp-ref" value={reference} onChange={(event) => setReference(event.target.value)} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="exp-notes">Notes (optional)</Label>
            <Textarea id="exp-notes" rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={createExpense.isPending}>
            Cancel
          </Button>
          <Button
            disabled={createExpense.isPending || !categoryId || description.trim().length < 3 || Number(amount) <= 0}
            onClick={() => {
              setError(null);
              void createExpense
                .mutateAsync({
                  category_id: categoryId,
                  description: description.trim(),
                  amount: Number(amount),
                  payment_method: method,
                  reference: reference.trim() || undefined,
                  expense_date: expenseDate,
                  notes: notes.trim() || undefined,
                })
                .then(() => onOpenChange(false))
                .catch((mutationError: unknown) =>
                  setError(mutationError instanceof Error ? mutationError.message : "The expense could not be saved")
                );
            }}
          >
            Save expense
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
