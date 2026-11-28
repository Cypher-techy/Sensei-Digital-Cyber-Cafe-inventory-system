"use client";

import * as React from "react";
import { Clock, Monitor, Play, Square } from "lucide-react";
import { formatMoney, formatQuantity } from "@sensei/shared";
import { useEndSession, useStartSession, useWorkstations } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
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
import { cn } from "@/lib/utils";

function elapsedMinutes(startedAt: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 60000));
}

export function WorkstationsView() {
  const { can } = useSession();
  const { data, isLoading, isError, error, refetch } = useWorkstations();
  const startSession = useStartSession();
  const endSession = useEndSession();

  const [starting, setStarting] = React.useState<{ id: string; name: string; rate: number } | null>(null);
  const [customerName, setCustomerName] = React.useState("");
  const [plannedMinutes, setPlannedMinutes] = React.useState("");
  const [tick, setTick] = React.useState(0);

  React.useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const canManage = can("workstations.manage");
  const workstations = data?.workstations ?? [];
  const busy = workstations.filter((station) => station.active_session).length;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Workstations"
        description="Live internet sessions. Ending a session produces a billable amount you can add to a sale."
      >
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="tabular-nums">{busy} in use</Badge>
          <Badge variant="outline" className="tabular-nums">{workstations.length - busy} free</Badge>
          <Button variant="ghost" size="sm" onClick={() => void refetch()}>
            Refresh
          </Button>
        </div>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={4} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Workstations could not be loaded."} onRetry={() => void refetch()} />
      ) : workstations.length === 0 ? (
        <EmptyState
          title="No workstations configured"
          description="Add workstations in the database seed to track internet sessions per machine."
          icon={Monitor}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {workstations.map((station) => {
            const active = station.active_session;
            const minutes = active ? elapsedMinutes(active.started_at) : 0;
            const accrued = active ? (minutes / 60) * Number(active.rate_per_hour ?? station.hourly_rate) : 0;
            const status = (station.status as string | undefined) ?? (active ? "in_use" : "available");

            return (
              <Card key={station.id} className={cn(active && "border-primary/40")}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-sm">{station.name}</CardTitle>
                      <p className="text-xs text-muted-foreground">{station.code}{station.location ? ` · ${station.location}` : ""}</p>
                    </div>
                    <Badge variant={active ? "success" : status === "maintenance" ? "destructive" : "outline"}>
                      {active ? "In use" : status.replace(/_/g, " ")}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5 pt-0">
                  <p className="text-xs text-muted-foreground">
                    {formatMoney(Number(station.hourly_rate))} per hour
                    {Number(station.minimum_minutes) > 0 ? ` · ${formatQuantity(station.minimum_minutes)} min minimum` : ""}
                  </p>

                  {active ? (
                    <>
                      <div className="rounded-lg bg-muted/60 p-2.5 text-sm">
                        <p className="flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">Customer</span>
                          <span className="truncate font-medium">{active.customer_name ?? active.customer?.full_name ?? "Walk-in"}</span>
                        </p>
                        <p className="flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">Elapsed</span>
                          <span className="tabular-nums">{minutes} min</span>
                        </p>
                        <p className="flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">Accrued</span>
                          <span className="font-semibold tabular-nums">{formatMoney(accrued)}</span>
                        </p>
                      </div>
                      {canManage ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full"
                          onClick={() => void endSession.mutateAsync({ session_id: active.id })}
                          disabled={endSession.isPending}
                        >
                          <Square className="size-3.5" aria-hidden />
                          End session
                        </Button>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <p className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock className="size-3" aria-hidden />
                        Ready for a customer
                      </p>
                      {canManage ? (
                        <Button
                          size="sm"
                          className="w-full"
                          disabled={status === "maintenance" || status === "offline"}
                          onClick={() => {
                            setStarting({ id: station.id, name: station.name, rate: Number(station.hourly_rate) });
                            setCustomerName("");
                            setPlannedMinutes("");
                          }}
                        >
                          <Play className="size-3.5" aria-hidden />
                          Start session
                        </Button>
                      ) : null}
                    </>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={Boolean(starting)} onOpenChange={(open) => (!open ? setStarting(null) : undefined)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Start a session</DialogTitle>
            <DialogDescription>{starting?.name} · {formatMoney(starting?.rate ?? 0)} per hour</DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="ws-customer">Customer name (optional)</Label>
              <Input id="ws-customer" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ws-minutes">Planned minutes (optional)</Label>
              <Input
                id="ws-minutes"
                value={plannedMinutes}
                onChange={(event) => setPlannedMinutes(event.target.value)}
                inputMode="numeric"
                placeholder="e.g. 60"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setStarting(null)} disabled={startSession.isPending}>
              Cancel
            </Button>
            <Button
              disabled={startSession.isPending || !starting}
              onClick={() => {
                if (!starting) return;
                void startSession
                  .mutateAsync({
                    workstation_id: starting.id,
                    customer_name: customerName.trim() || undefined,
                    planned_minutes: plannedMinutes ? Number(plannedMinutes) : undefined,
                  })
                  .then(() => setStarting(null));
              }}
            >
              Start
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <span className="sr-only" aria-live="polite">
        Updating session timers · {tick}
      </span>
    </div>
  );
}
