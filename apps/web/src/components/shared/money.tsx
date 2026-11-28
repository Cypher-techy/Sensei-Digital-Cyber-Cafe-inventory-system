import { cn } from "@/lib/utils";
import { formatMoney, formatQuantity } from "@sensei/shared";

/** Money is always right-aligned and tabular so columns line up. */
export function Money({
  value,
  className,
  symbol = false,
  muted,
}: {
  value: string | number | null | undefined;
  className?: string;
  symbol?: boolean;
  muted?: boolean;
}) {
  const numeric = Number(value ?? 0);
  return (
    <span className={cn("tabular-nums", muted && numeric === 0 && "text-muted-foreground", className)}>
      {formatMoney(numeric, { symbol })}
    </span>
  );
}

export function Quantity({ value, className }: { value: string | number | null | undefined; className?: string }) {
  return <span className={cn("tabular-nums", className)}>{formatQuantity(value)}</span>;
}
