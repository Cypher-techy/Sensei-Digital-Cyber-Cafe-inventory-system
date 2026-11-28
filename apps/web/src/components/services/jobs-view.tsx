"use client";

import * as React from "react";
import { ArrowRight, Printer, Plus, Users } from "lucide-react";
import {
  formatDateTime,
  formatMoney,
  formatQuantity,
  JOB_STATUS_FLOW,
  JOB_STATUS_LABELS,
  type JobStatus,
} from "@sensei/shared";
import { useCreateJob, useJobs, useServices, useUpdateJobStatus } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { DataPagination } from "@/components/shared/data-pagination";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { JobStatusBadge } from "@/components/shared/status-badge";
import { Money } from "@/components/shared/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const COLUMNS: JobStatus[] = ["received", "in_progress", "waiting", "completed"];

export function JobsView() {
  const { can } = useSession();
  const [view, setView] = React.useState<"board" | "list">("board");
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState("all");
  const [page, setPage] = React.useState(1);
  const [createOpen, setCreateOpen] = React.useState(false);

  const { data, isLoading, isError, error, refetch } = useJobs({
    search: search || undefined,
    status,
    page,
    page_size: view === "board" ? 100 : 25,
  });

  const updateStatus = useUpdateJobStatus();
  const canWrite = can("jobs.write");

  const jobs = data?.data ?? [];

  const grouped = React.useMemo(() => {
    const map: Record<string, typeof jobs> = { received: [], in_progress: [], waiting: [], completed: [], cancelled: [] };
    for (const job of jobs) {
      const key = job.status as string;
      (map[key] ??= []).push(job);
    }
    return map;
  }, [jobs]);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Jobs queue"
        description="Every print job, lamination, scan or typing task moves through the same lifecycle so nothing is lost."
        actions={
          <>
            <Tabs value={view} onValueChange={(value) => setView(value as typeof view)}>
              <TabsList className="h-9">
                <TabsTrigger value="board" className="text-xs">Board</TabsTrigger>
                <TabsTrigger value="list" className="text-xs">List</TabsTrigger>
              </TabsList>
            </Tabs>
            {canWrite ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" aria-hidden />
                New job
              </Button>
            ) : null}
          </>
        }
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder="Search job number, customer or service…" className="sm:max-w-xs" />
          {view === "list" ? (
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-9 w-[170px]">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {(Object.keys(JOB_STATUS_LABELS) as JobStatus[]).map((jobStatus) => (
                  <SelectItem key={jobStatus} value={jobStatus}>
                    {JOB_STATUS_LABELS[jobStatus]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Badge variant="outline" className="sm:ml-auto tabular-nums">
            {data?.pagination.total ?? 0} jobs
          </Badge>
        </div>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={5} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Jobs could not be loaded."} onRetry={() => void refetch()} />
      ) : jobs.length === 0 ? (
        <EmptyState
          title="No jobs in the queue"
          description="Create a job when a customer brings printing, scanning or typing work."
          icon={Printer}
          action={
            canWrite ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" aria-hidden />
                Create a job
              </Button>
            ) : undefined
          }
        />
      ) : view === "board" ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {COLUMNS.map((column) => (
            <div key={column} className="flex flex-col rounded-xl border border-border bg-muted/30">
              <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {JOB_STATUS_LABELS[column]}
                </h3>
                <Badge variant="secondary" className="tabular-nums">
                  {grouped[column]?.length ?? 0}
                </Badge>
              </div>
              <div className="flex-1 space-y-2 p-2">
                {(grouped[column] ?? []).length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-muted-foreground">Nothing here</p>
                ) : (
                  (grouped[column] ?? []).map((job) => (
                    <JobCard
                      key={job.id}
                      job={job}
                      onAdvance={(nextStatus) => void updateStatus.mutateAsync({ id: job.id, status: nextStatus })}
                      pending={updateStatus.isPending}
                      canWrite={canWrite}
                    />
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <ul className="divide-y divide-border/70">
              {jobs.map((job) => (
                <li key={job.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {job.job_number} · {job.service_name}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {job.customer_name ?? "Walk-in"}
                      {job.pages ? ` · ${job.pages} pages × ${job.copies}` : ""}
                      {" · "}
                      {formatDateTime(job.received_at)}
                    </p>
                  </div>
                  <JobStatusBadge status={job.status} />
                  <Money value={job.final_total || job.quoted_total} className="text-sm font-semibold" />
                  {canWrite ? (
                    <div className="flex gap-1">
                      {(JOB_STATUS_FLOW[job.status] ?? []).slice(0, 2).map((next) => (
                        <Button
                          key={next}
                          size="sm"
                          variant="outline"
                          onClick={() => void updateStatus.mutateAsync({ id: job.id, status: next })}
                          disabled={updateStatus.isPending}
                        >
                          {JOB_STATUS_LABELS[next]}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="border-t border-border px-4">
              <DataPagination page={page} pageSize={25} total={data?.pagination.total ?? 0} onPageChange={setPage} />
            </div>
          </CardContent>
        </Card>
      )}

      <CreateJobDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}

function JobCard({
  job,
  onAdvance,
  pending,
  canWrite,
}: {
  job: {
    id: string;
    job_number: string;
    service_name: string;
    customer_name: string | null;
    status: JobStatus;
    pages: number | null;
    copies: number;
    priority: string;
    quoted_total: string;
    final_total: string;
    assigned_profile?: { full_name: string } | null;
  };
  onAdvance: (status: JobStatus) => void;
  pending: boolean;
  canWrite: boolean;
}) {
  const next = (JOB_STATUS_FLOW[job.status] ?? []).find((status) => status !== "cancelled");

  return (
    <Card className={cn("p-2.5", job.priority === "urgent" && "border-destructive/40", job.priority === "high" && "border-warning/40")}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium leading-tight">{job.service_name}</p>
          <p className="truncate text-[11px] text-muted-foreground">{job.job_number}</p>
        </div>
        {job.priority !== "normal" ? (
          <Badge variant={job.priority === "urgent" ? "destructive" : "warning"} className="text-[10px] capitalize">
            {job.priority}
          </Badge>
        ) : null}
      </div>

      <p className="mt-1 truncate text-xs text-muted-foreground">{job.customer_name ?? "Walk-in"}</p>

      <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
        {job.pages ? (
          <Badge variant="outline" className="text-[10px]">
            {formatQuantity(job.pages)}p × {job.copies}
          </Badge>
        ) : null}
        {job.assigned_profile?.full_name ? (
          <Badge variant="outline" className="text-[10px]">
            <Users className="mr-0.5 size-2.5" aria-hidden />
            {job.assigned_profile.full_name.split(" ")[0]}
          </Badge>
        ) : null}
        <span className="ml-auto font-medium tabular-nums text-foreground">
          {formatMoney(Number(job.final_total || job.quoted_total))}
        </span>
      </div>

      {canWrite && next ? (
        <Button
          size="sm"
          variant="ghost"
          className="mt-1.5 h-7 w-full justify-center text-[11px]"
          onClick={() => onAdvance(next)}
          disabled={pending}
        >
          Move to {JOB_STATUS_LABELS[next]}
          <ArrowRight className="size-3" aria-hidden />
        </Button>
      ) : null}
    </Card>
  );
}

function CreateJobDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data: services } = useServices();
  const createJob = useCreateJob();

  const [serviceId, setServiceId] = React.useState("");
  const [customerName, setCustomerName] = React.useState("");
  const [customerPhone, setCustomerPhone] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [pages, setPages] = React.useState("1");
  const [copies, setCopies] = React.useState("1");
  const [colourMode, setColourMode] = React.useState<"black_white" | "colour">("black_white");
  const [duplex, setDuplex] = React.useState(false);
  const [paperSize, setPaperSize] = React.useState("A4");
  const [priority, setPriority] = React.useState("normal");
  const [error, setError] = React.useState<string | null>(null);

  const service = (services?.services ?? []).find((item) => item.id === serviceId);

  const estimate = React.useMemo(() => {
    if (!service) return 0;
    const unit = service.supports_print_options
      ? Number(colourMode === "colour" ? service.color_price ?? service.unit_price : service.bw_price ?? service.unit_price)
      : Number(service.unit_price);
    const total = Number(pages || 0) * Number(copies || 1) * unit;
    return Math.max(total, Number(service.minimum_charge ?? 0));
  }, [service, pages, copies, colourMode]);

  React.useEffect(() => {
    if (open) {
      setServiceId("");
      setCustomerName("");
      setCustomerPhone("");
      setDescription("");
      setPages("1");
      setCopies("1");
      setColourMode("black_white");
      setDuplex(false);
      setPaperSize("A4");
      setPriority("normal");
      setError(null);
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>New job</DialogTitle>
          <DialogDescription>The price is a quote; the final amount is recomputed when it is billed at the POS.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label>Service</Label>
            <Select value={serviceId} onValueChange={setServiceId}>
              <SelectTrigger>
                <SelectValue placeholder="Choose a service" />
              </SelectTrigger>
              <SelectContent className="max-h-64">
                {(services?.services ?? []).filter((item) => item.is_active).map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="job-customer">Customer name</Label>
              <Input id="job-customer" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="job-phone">Phone</Label>
              <Input id="job-phone" value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} inputMode="tel" />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="job-description">What are we doing?</Label>
            <Textarea
              id="job-description"
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="e.g. Print 24 pages of CV, black and white, stapled"
            />
          </div>

          {service?.supports_print_options ? (
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="job-pages" className="text-xs">Pages</Label>
                <Input id="job-pages" value={pages} onChange={(event) => setPages(event.target.value)} inputMode="numeric" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="job-copies" className="text-xs">Copies</Label>
                <Input id="job-copies" value={copies} onChange={(event) => setCopies(event.target.value)} inputMode="numeric" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Colour</Label>
                <Select value={colourMode} onValueChange={(value) => setColourMode(value as typeof colourMode)}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="black_white">Black &amp; white</SelectItem>
                    <SelectItem value="colour">Colour</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Paper</Label>
                <Select value={paperSize} onValueChange={setPaperSize}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="A4">A4</SelectItem>
                    <SelectItem value="A3">A3</SelectItem>
                    <SelectItem value="A5">A5</SelectItem>
                    <SelectItem value="Legal">Legal</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label className="text-xs">Priority</Label>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="low">Low</SelectItem>
                <SelectItem value="normal">Normal</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="urgent">Urgent</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between rounded-lg bg-muted/60 px-3 py-2 text-sm">
            <span className="text-muted-foreground">Estimated charge</span>
            <span className="font-semibold tabular-nums">{formatMoney(estimate)}</span>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={createJob.isPending}>
            Cancel
          </Button>
          <Button
            disabled={createJob.isPending || !serviceId || description.trim().length < 3}
            onClick={() => {
              setError(null);
              void createJob
                .mutateAsync({
                  service_id: serviceId,
                  customer_name: customerName.trim() || undefined,
                  customer_phone: customerPhone.trim() || undefined,
                  description: description.trim(),
                  quantity: 1,
                  pages: service?.supports_print_options ? Number(pages || 1) : undefined,
                  copies: service?.supports_print_options ? Number(copies || 1) : 1,
                  paper_size: paperSize,
                  colour_mode: service?.supports_print_options ? colourMode : undefined,
                  duplex,
                  quoted_total: estimate,
                  priority,
                })
                .then(() => onOpenChange(false))
                .catch((mutationError: unknown) =>
                  setError(mutationError instanceof Error ? mutationError.message : "The job could not be created")
                );
            }}
          >
            Create job
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
