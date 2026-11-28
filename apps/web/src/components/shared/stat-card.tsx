import * as React from "react";
import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";

export function StatCard({
  label,
  value,
  hint,
  change,
  icon: Icon,
  tone = "default",
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  change?: number | null;
  icon?: LucideIcon;
  tone?: "default" | "success" | "warning" | "destructive";
  className?: string;
}) {
  const toneClasses = {
    default: "bg-primary/8 text-primary",
    success: "bg-success/10 text-success",
    warning: "bg-warning/15 text-[oklch(0.45_0.12_70)]",
    destructive: "bg-destructive/10 text-destructive",
  } as const;

  const TrendIcon = change === null || change === undefined ? Minus : change > 0 ? ArrowUpRight : change < 0 ? ArrowDownRight : Minus;
  const trendTone =
    change === null || change === undefined || change === 0
      ? "text-muted-foreground"
      : change > 0
        ? "text-success"
        : "text-destructive";

  return (
    <Card className={cn("p-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
          <p className="truncate text-2xl font-semibold tabular-nums">{value}</p>
          {hint ? <p className="truncate text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        {Icon ? (
          <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", toneClasses[tone])}>
            <Icon className="size-[18px]" aria-hidden />
          </span>
        ) : null}
      </div>
      {change !== undefined && change !== null ? (
        <p className={cn("mt-3 flex items-center gap-1 text-xs font-medium", trendTone)}>
          <TrendIcon className="size-3.5" aria-hidden />
          {Math.abs(change).toFixed(1)}% vs previous period
        </p>
      ) : null}
    </Card>
  );
}
