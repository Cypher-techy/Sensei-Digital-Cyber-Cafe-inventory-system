/**
 * GET /api/v1/verify/[code]
 *
 * Public receipt verification (the QR code on a printed receipt points here).
 * This is the one read path that works without a session, so it is deliberately
 * narrow: no phone numbers, no customer accounts, no payment references — only
 * enough for a customer or inspector to confirm the receipt is genuine.
 */
import { apiError, apiSuccess, handleApiError } from "@/lib/api/responses";
import { enforceRateLimit, clientKey } from "@/lib/api/rate-limit";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { tryGetServerEnv } from "@/lib/env";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface SnapshotItem {
  description?: string;
  quantity?: string | number;
  line_total?: string | number;
}

export async function GET(request: Request, context: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await context.params;
    enforceRateLimit(clientKey(request, "verify"), 60, 60_000);

    // A deployment without Supabase cannot verify anything. Say so plainly instead of
    // returning a 500 that looks like an invalid receipt.
    if (!tryGetServerEnv().ok) {
      return apiError(503, "not_configured", "Receipt verification is not available on this deployment yet.");
    }

    if (!/^[A-Za-z0-9-]{6,40}$/.test(code)) {
      return apiSuccess({ valid: false, reason: "That verification code is not in a recognised format." });
    }

    const client = createServiceRoleClient();

    const { data: receipt, error } = await client
      .from("receipts")
      .select("receipt_number, verification_code, sale_id, snapshot, created_at, printed_count")
      .eq("verification_code", code.toUpperCase())
      .maybeSingle();

    if (error) throw new Error(error.message);

    if (!receipt) {
      return apiSuccess({ valid: false, reason: "No receipt matches this code." });
    }

    const { data: sale } = await client
      .from("sales")
      .select("sale_number, status, payment_status, subtotal, discount_total, total, amount_paid, amount_due, created_at, cancelled_at")
      .eq("id", receipt.sale_id)
      .maybeSingle();

    const snapshot = (receipt.snapshot ?? {}) as { items?: SnapshotItem[]; business?: { name?: string } };

    return apiSuccess({
      valid: true,
      receipt: {
        receipt_number: receipt.receipt_number,
        issued_at: receipt.created_at,
        reprints: receipt.printed_count ?? 0,
        business: snapshot.business?.name ?? "Sensei Digital Cyber Cafe",
        items: (snapshot.items ?? []).map((item) => ({
          description: item.description ?? "Item",
          quantity: item.quantity ?? 1,
          line_total: item.line_total ?? 0,
        })),
      },
      sale: sale
        ? {
            sale_number: sale.sale_number,
            status: sale.status,
            payment_status: sale.payment_status,
            subtotal: sale.subtotal,
            discount_total: sale.discount_total,
            total: sale.total,
            amount_paid: sale.amount_paid,
            amount_due: sale.amount_due,
            cancelled_at: sale.cancelled_at,
          }
        : null,
    });
  } catch (error) {
    return handleApiError(error, "verify-receipt");
  }
}
