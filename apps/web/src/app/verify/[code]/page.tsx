import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck, ShieldAlert, Wifi } from "lucide-react";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { formatDateTime, formatMoney } from "@sensei/shared";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Receipt verification", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

interface VerifyPageProps {
  params: Promise<{ code: string }>;
}

/**
 * Server-rendered receipt verification. A customer can scan the QR code on a
 * thermal receipt with any phone and see whether it is genuine.
 */
export default async function VerifyPage({ params }: VerifyPageProps) {
  const { code } = await params;
  const upper = decodeURIComponent(code).toUpperCase();

  let receipt: {
    receipt_number: string;
    verification_code: string;
    created_at: string;
    sale_id: string;
    snapshot: unknown;
  } | null = null;
  let sale: {
    sale_number: string;
    status: string;
    payment_status: string;
    subtotal: string;
    discount_total: string;
    total: string;
    amount_paid: string;
    amount_due: string;
    cancelled_at: string | null;
  } | null = null;
  let configurationProblem = false;

  try {
    const client = createServiceRoleClient();
    const { data } = await client
      .from("receipts")
      .select("receipt_number, verification_code, created_at, sale_id, snapshot")
      .eq("verification_code", upper)
      .maybeSingle();

    receipt = data ?? null;

    if (receipt) {
      const { data: saleRow } = await client
        .from("sales")
        .select("sale_number, status, payment_status, subtotal, discount_total, total, amount_paid, amount_due, cancelled_at")
        .eq("id", receipt.sale_id)
        .maybeSingle();
      sale = saleRow ?? null;
    }
  } catch {
    configurationProblem = true;
  }

  const snapshot = (receipt?.snapshot ?? {}) as {
    items?: Array<{ description?: string; quantity?: string | number; line_total?: string | number }>;
    business?: { name?: string; address?: string | null; phone?: string | null };
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center px-5 py-10">
      <div className="mb-5 flex items-center gap-2.5">
        <span className="grid size-9 place-items-center rounded-lg bg-brand-600 text-white">
          <Wifi className="size-4" aria-hidden />
        </span>
        <div>
          <p className="text-sm font-semibold">{snapshot.business?.name ?? "Sensei Digital Cyber Cafe"}</p>
          <p className="text-xs text-muted-foreground">Receipt verification · Nairobi</p>
        </div>
      </div>

      {configurationProblem ? (
        <Card>
          <CardContent className="flex items-start gap-2.5 p-4 text-sm">
            <ShieldAlert className="mt-0.5 size-4 text-warning" aria-hidden />
            <p className="text-muted-foreground">
              Verification is temporarily unavailable because the service is not configured. Ask staff to confirm the
              receipt in the system.
            </p>
          </CardContent>
        </Card>
      ) : !receipt ? (
        <Card className="border-destructive/30">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldAlert className="size-5 text-destructive" aria-hidden />
              Not a valid receipt
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>
              The code <span className="font-mono text-foreground">{upper}</span> does not match any receipt issued by
              this business.
            </p>
            <p>Check the code was typed correctly, or ask staff to print the receipt again.</p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <BadgeCheck className="size-5 text-success" aria-hidden />
              Genuine receipt
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="space-y-1">
              <Row label="Receipt" value={receipt.receipt_number} />
              <Row label="Sale" value={sale?.sale_number ?? "—"} />
              <Row label="Issued" value={formatDateTime(receipt.created_at)} />
              <Row
                label="Sale status"
                value={
                  <Badge variant={sale?.cancelled_at ? "destructive" : sale?.status === "completed" ? "success" : "secondary"} className="capitalize">
                    {sale?.cancelled_at ? "cancelled" : (sale?.status ?? "unknown").replace(/_/g, " ")}
                  </Badge>
                }
              />
            </div>

            {snapshot.items && snapshot.items.length > 0 ? (
              <div className="rounded-lg border border-border p-2.5">
                <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Items</p>
                <ul className="space-y-0.5">
                  {snapshot.items.slice(0, 10).map((item, index) => (
                    <li key={index} className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="truncate">
                        {item.description ?? "Item"}
                        <span className="text-muted-foreground"> × {item.quantity ?? 1}</span>
                      </span>
                      <span className="tabular-nums">{formatMoney(Number(item.line_total ?? 0))}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {sale ? (
              <div className="space-y-1 border-t border-border pt-2">
                <Row label="Subtotal" value={formatMoney(Number(sale.subtotal))} />
                {Number(sale.discount_total) > 0 ? <Row label="Discount" value={`−${formatMoney(Number(sale.discount_total))}`} /> : null}
                <Row label="Total" value={<span className="font-semibold">{formatMoney(Number(sale.total))}</span>} />
                <Row label="Paid" value={formatMoney(Number(sale.amount_paid))} />
                {Number(sale.amount_due) > 0 ? <Row label="Balance due" value={formatMoney(Number(sale.amount_due))} /> : null}
              </div>
            ) : null}

            <p className="text-[11px] text-muted-foreground">
              Personal details are never shown on this page. Amounts are in Kenyan Shillings and no tax applies.
            </p>
          </CardContent>
        </Card>
      )}

      <div className="mt-5 flex justify-center">
        <Button asChild variant="ghost" size="sm">
          <Link href="/">Open the Sensei app</Link>
        </Button>
      </div>
    </main>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm">{value}</span>
    </div>
  );
}
