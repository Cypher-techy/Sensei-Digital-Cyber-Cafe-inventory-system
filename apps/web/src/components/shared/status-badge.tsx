import { cn } from "@/lib/utils";
import {
  EXPENSE_STATUS_LABELS,
  JOB_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  SALE_STATUS_LABELS,
  type ExpenseStatus,
  type JobStatus,
  type PaymentMethod,
  type PaymentStatus,
  type SaleStatus,
} from "@sensei/shared";
import { Badge } from "@/components/ui/badge";

type Variant = "default" | "secondary" | "outline" | "success" | "warning" | "destructive" | "info";

const SALE_VARIANTS: Partial<Record<SaleStatus, Variant>> = {
  completed: "success",
  held: "warning",
  pending_payment: "info",
  partially_refunded: "warning",
  refunded: "outline",
  cancelled: "destructive",
};

const PAYMENT_VARIANTS: Partial<Record<PaymentStatus, Variant>> = {
  successful: "success",
  pending: "warning",
  failed: "destructive",
  cancelled: "outline",
  refunded: "outline",
  reversed: "destructive",
};

const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: "Pending",
  successful: "Successful",
  failed: "Failed",
  cancelled: "Cancelled",
  reversed: "Reversed",
  refunded: "Refunded",
};

const JOB_VARIANTS: Partial<Record<JobStatus, Variant>> = {
  received: "info",
  in_progress: "default",
  waiting: "warning",
  completed: "success",
  cancelled: "destructive",
};

const EXPENSE_VARIANTS: Partial<Record<ExpenseStatus, Variant>> = {
  draft: "secondary",
  pending_approval: "warning",
  approved: "success",
  rejected: "destructive",
  reimbursed: "info",
};

export function SaleStatusBadge({ status, className }: { status: SaleStatus | string; className?: string }) {
  const variant = SALE_VARIANTS[status as SaleStatus] ?? "secondary";
  const label = SALE_STATUS_LABELS[status as SaleStatus] ?? String(status).replace(/_/g, " ");
  return (
    <Badge variant={variant} className={cn("capitalize", className)}>
      {label}
    </Badge>
  );
}

export function PaymentStatusBadge({ status, className }: { status: PaymentStatus | string; className?: string }) {
  const variant = PAYMENT_VARIANTS[status as PaymentStatus] ?? "secondary";
  const label = PAYMENT_STATUS_LABELS[status as PaymentStatus] ?? String(status).replace(/_/g, " ");
  return (
    <Badge variant={variant} className={cn("capitalize", className)}>
      {label}
    </Badge>
  );
}

export function JobStatusBadge({ status, className }: { status: JobStatus | string; className?: string }) {
  const variant = JOB_VARIANTS[status as JobStatus] ?? "secondary";
  const label = JOB_STATUS_LABELS[status as JobStatus] ?? String(status).replace(/_/g, " ");
  return (
    <Badge variant={variant} className={cn("capitalize", className)}>
      {label}
    </Badge>
  );
}

export function ExpenseStatusBadge({ status, className }: { status: ExpenseStatus | string; className?: string }) {
  const variant = EXPENSE_VARIANTS[status as ExpenseStatus] ?? "secondary";
  const label = EXPENSE_STATUS_LABELS[status as ExpenseStatus] ?? String(status).replace(/_/g, " ");
  return (
    <Badge variant={variant} className={cn("capitalize", className)}>
      {label}
    </Badge>
  );
}

export function MethodBadge({ method, className }: { method: PaymentMethod | string; className?: string }) {
  const label = PAYMENT_METHOD_LABELS[method as PaymentMethod] ?? String(method).replace(/_/g, " ");
  const variant: Variant =
    method === "mpesa" ? "success" : method === "cash" ? "default" : method === "card" ? "info" : "secondary";
  return (
    <Badge variant={variant} className={cn("capitalize", className)}>
      {label}
    </Badge>
  );
}

export function StockBadge({ status }: { status: string }) {
  const map: Record<string, { variant: Variant; label: string }> = {
    in_stock: { variant: "success", label: "In stock" },
    low_stock: { variant: "warning", label: "Low stock" },
    out_of_stock: { variant: "destructive", label: "Out of stock" },
    untracked: { variant: "outline", label: "Service item" },
  };
  const entry = map[status] ?? { variant: "outline" as Variant, label: status.replace(/_/g, " ") };
  return <Badge variant={entry.variant}>{entry.label}</Badge>;
}
