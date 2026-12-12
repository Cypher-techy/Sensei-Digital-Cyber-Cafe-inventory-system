/**
 * POST /api/v1/sales/checkout
 *
 * Trusted POS checkout. The browser only supplies item identifiers, quantities
 * and intended payment instruments; every price, discount and total is resolved
 * inside the atomic database function.
 *
 * Server responsibilities added here:
 *   * authentication + role check,
 *   * Zod validation of the payload shape,
 *   * per-cashier rate limiting and idempotency key enforcement,
 *   * kicking off Daraja STK Push for M-Pesa legs *after* the transaction is
 *     committed (a prompt being sent never marks the sale paid).
 */
import { checkoutSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { clientKey, enforceRateLimit, RateLimitError } from "@/lib/api/rate-limit";
import { rpc } from "@/lib/supabase/server";
import { initiateStkForPayment } from "@/lib/payments/initiate";
import { dispatchNotifications } from "@/lib/notifications/dispatch";
import { sweepExpiredSales } from "@/lib/maintenance";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { userId, role, supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);

    // Give back stock held by abandoned M-Pesa prompts before pricing this sale.
    // Cheap no-op outside its interval, and it never fails the checkout.
    await sweepExpiredSales("checkout");

    enforceRateLimit(clientKey(request, "checkout", userId), 30, 60_000);

    const body = await readJson(request);
    const payload = checkoutSchema.parse(body);

    const result = await rpc<{
      sale_id: string;
      sale_number: string;
      status: string;
      payment_status: string;
      subtotal: string;
      discount_total: string;
      tax_total: string;
      total: string;
      amount_paid: string;
      amount_due: string;
      change_given: string;
      credit_amount?: string;
      payment_pending: boolean;
      receipt_number?: string;
      receipt_verification_code?: string;
      payments: Array<{
        id: string;
        method: string;
        status: string;
        amount: string;
        reference: string | null;
        payer_phone?: string | null;
      }>;
      idempotent_replay: boolean;
      held?: boolean;
    }>(supabase, "checkout_sale", {
      p_payload: {
        customer_id: payload.customer_id,
        items: payload.items,
        discount_total: payload.discount_total,
        payments: payload.payments,
        cash_tendered: payload.cash_tendered,
        hold: payload.hold,
        hold_label: payload.hold_label,
        resume_sale_id: payload.resume_sale_id,
        notes: payload.notes,
      },
      p_idempotency_key: payload.idempotency_key,
    });

    // Start the STK Push for any M-Pesa leg. Failures are reported per payment
    // and never invalidate the sale: the cashier can retry or switch method.
    const mpesaResults: Array<{ payment_id: string; started: boolean; message: string }> = [];

    if (!result.idempotent_replay && !payload.hold) {
      const pendingMpesa = result.payments.filter((p) => p.method === "mpesa" && p.status === "pending");

      for (const payment of pendingMpesa) {
        const phone =
          payload.payments.find((p) => p.method === "mpesa")?.phone ?? payment.payer_phone ?? undefined;

        const outcome = await initiateStkForPayment({
          supabase,
          paymentId: payment.id,
          saleId: result.sale_id,
          saleNumber: result.sale_number,
          amount: Number(payment.amount),
          phone,
          requestedBy: userId,
          role,
        });

        mpesaResults.push({ payment_id: payment.id, ...outcome });
      }
    }

    // Deliver the owner's alert now. Waiting for a scheduler would make an
    // "immediate" notification arrive minutes — or on a free tier, a day — later.
    // Failures are logged inside dispatchNotifications and never affect the sale.
    const notifications = await dispatchNotifications("sale.checkout");

    return apiSuccess({
      sale: result,
      mpesa: mpesaResults,
      notifications: { delivered: notifications.summary?.push_sent ?? 0 },
    });
  } catch (error) {
    if (error instanceof RateLimitError) {
      return handleApiError(
        Object.assign(new Error(error.message), { code: "rate_limited", status: 429 }),
        "checkout"
      );
    }
    return handleApiError(error, "checkout");
  }
}
