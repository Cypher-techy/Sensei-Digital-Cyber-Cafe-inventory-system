"use client";

import * as React from "react";
import { Banknote, Calculator, Lock } from "lucide-react";
import { formatDateTime, formatMoney } from "@sensei/shared";
import { useCashSessions, useCloseCashSession } from "@/hooks/use-api";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export function CashView() {
  const { can, session } = useSession();
  const [closing, setClosing] = React.useState<{ id: string; expected: number; cashier: string } | null>(null);
  const [counted, setCounted] = React.useState("");
  const [notes, setNotes] = React.useState("");

  const { data, isLoading, isError, error, refetch } = useCashSessions({});
  const closeSession = useCloseCashSession();

  const sessions = data?.sessions ?? [];
  const openSessions = sessions.filter((cashSession) => cashSession.status === "open");
  const myOpen = openSessions.find((cashSession) => cashSession.cashier_id === session?.profile.id);

  const totalVariance = sessions.reduce((sum, cashSession) => sum + Number(cashSession.variance ?? 0), 0);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Cash drawer"
        description="Every shift opens a cash session. Closing it compares what should be in the drawer with what you counted."
        actions={
          <Badge variant="outline" className="tabular-nums">
            {openSessions.length} open session{openSessions.length === 1 ? "" : "s"}
          </Badge>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Open sessions</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{openSessions.length}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Cash expected in drawers</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {formatMoney(openSessions.reduce((sum, cashSession) => sum + Number(cashSession.expected_cash ?? 0), 0))}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Total variance (all sessions)</p>
          <p className={cn("mt-1 text-2xl font-semibold tabular-nums", totalVariance < 0 ? "text-destructive" : totalVariance > 0 ? "text-warning" : "")}>
            {formatMoney(totalVariance)}
          </p>
        </Card>
      </div>

      {myOpen && can("cash.manage") ? (
        <Card className="mb-5 border-primary/40">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Your open session · {myOpen.session_number}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-0">
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
              <span className="text-xs text-muted-foreground">Opened {formatDateTime(myOpen.opened_at)}</span>
              <span className="text-xs text-muted-foreground">Expected <Money value={myOpen.expected_cash} className="text-foreground" /></span>
              <span className="text-xs text-muted-foreground">Cash sales <Money value={myOpen.total_cash_sales} className="text-foreground" /></span>
              <span className="text-xs text-muted-foreground">M-Pesa <Money value={myOpen.total_mpesa} className="text-foreground" /></span>
            </div>
            <Button
              size="sm"
              onClick={() => {
                setClosing({ id: myOpen.id, expected: Number(myOpen.expected_cash ?? 0), cashier: session?.profile.full_name ?? "" });
                setCounted("");
                setNotes("");
              }}
            >
              <Calculator className="size-4" aria-hidden />
              Close & reconcile
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {isLoading ? (
        <LoadingState rows={4} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Cash sessions could not be loaded."} onRetry={() => void refetch()} />
      ) : sessions.length === 0 ? (
        <EmptyState
          title="No cash sessions yet"
          description="A session opens automatically the first time a cashier completes a sale."
          icon={Banknote}
        />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Session</TableHead>
                <TableHead>Cashier</TableHead>
                <TableHead>Opened</TableHead>
                <TableHead>Closed</TableHead>
                <TableHead className="text-right">Cash sales</TableHead>
                <TableHead className="text-right">Expected</TableHead>
                <TableHead className="text-right">Counted</TableHead>
                <TableHead className="text-right">Variance</TableHead>
                <TableHead>Status</TableHead>
                {can("cash.manage") ? <TableHead /> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sessions.map((cashSession) => {
                const variance = Number(cashSession.variance ?? 0);
                return (
                  <TableRow key={cashSession.id}>
                    <TableCell className="font-medium">{cashSession.session_number}</TableCell>
                    <TableCell className="text-sm">{(cashSession.cashier?.full_name as string | undefined) ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(cashSession.opened_at)}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {cashSession.closed_at ? formatDateTime(cashSession.closed_at) : "—"}
                    </TableCell>
                    <TableCell className="text-right"><Money value={cashSession.total_cash_sales} /></TableCell>
                    <TableCell className="text-right"><Money value={cashSession.expected_cash} /></TableCell>
                    <TableCell className="text-right">
                      {cashSession.counted_cash === null ? <span className="text-muted-foreground">—</span> : <Money value={cashSession.counted_cash} />}
                    </TableCell>
                    <TableCell className={cn("text-right", variance < 0 && "text-destructive", variance > 0 && "text-warning")}>
                      {cashSession.variance === null ? "—" : <Money value={variance} />}
                    </TableCell>
                    <TableCell>
                      <Badge variant={cashSession.status === "open" ? "info" : cashSession.status === "reconciled" ? "success" : "secondary"} className="capitalize">
                        {String(cashSession.status).replace(/_/g, " ")}
                      </Badge>
                    </TableCell>
                    {can("cash.manage") ? (
                      <TableCell className="text-right">
                        {cashSession.status === "open" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setClosing({
                                id: cashSession.id,
                                expected: Number(cashSession.expected_cash ?? 0),
                                cashier: (cashSession.cashier?.full_name as string | undefined) ?? "",
                              });
                              setCounted("");
                              setNotes("");
                            }}
                          >
                            <Lock className="size-3.5" aria-hidden />
                            Close
                          </Button>
                        ) : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      <Dialog open={Boolean(closing)} onOpenChange={(open) => (!open ? setClosing(null) : undefined)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Close cash session</DialogTitle>
            <DialogDescription>
              {closing?.cashier} · expected {formatMoney(closing?.expected ?? 0)} in the drawer.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="counted-cash">Counted cash</Label>
              <Input
                id="counted-cash"
                value={counted}
                onChange={(event) => setCounted(event.target.value)}
                inputMode="decimal"
                placeholder={String(closing?.expected ?? 0)}
              />
            </div>
            {counted ? (
              <p
                className={cn(
                  "text-sm font-medium",
                  Number(counted) - (closing?.expected ?? 0) < 0 ? "text-destructive" : "text-success"
                )}
              >
                Variance {formatMoney(Number(counted) - (closing?.expected ?? 0))}
              </p>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="cash-notes">Notes (optional)</Label>
              <Textarea id="cash-notes" rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setClosing(null)} disabled={closeSession.isPending}>
              Cancel
            </Button>
            <Button
              disabled={closeSession.isPending || counted === ""}
              onClick={() => {
                if (!closing) return;
                void closeSession
                  .mutateAsync({
                    session_id: closing.id,
                    counted_cash: Number(counted),
                    notes: notes.trim() || undefined,
                  })
                  .then(() => {
                    setClosing(null);
                    void refetch();
                  });
              }}
            >
              Close session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
