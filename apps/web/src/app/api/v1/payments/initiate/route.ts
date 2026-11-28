/**
 * POST /api/v1/payments/initiate
 *
 * Sends (or resends) an STK Push for an existing pending M-Pesa payment.
 * Used by the POS when the customer did not receive the first prompt.
 */
import { initiatePaymentSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { clientKey, enforceRateLimit } from "@/lib/api/rate-limit";
import { initiateStkForPayment } from "@/lib/payments/initiate";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { userId, role, supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    enforceRateLimit(clientKey(request, "mpesa-initiate", userId), 10, 60_000);

    const { payment_id, phone } = initiatePaymentSchema.parse(await readJson(request));

    const { data: payment, error } = await supabase
      .from("payments")
      .select("id, sale_id, method, status, amount, payer_phone, sale:sales(sale_number)")
      .eq("id", payment_id)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!payment) {
      return handleApiError(new Error("Payment not found"), "mpesa-initiate");
    }
    if (payment.method !== "mpesa") {
      return handleApiError(new Error("This payment is not an M-Pesa payment"), "mpesa-initiate");
    }
    if (payment.status !== "pending") {
      return handleApiError(
        new Error(`This payment is already ${payment.status} and cannot be re-requested.`),
        "mpesa-initiate"
      );
    }

    const sale = payment.sale as unknown as { sale_number: string } | null;

    const outcome = await initiateStkForPayment({
      supabase,
      paymentId: payment.id as string,
      saleId: payment.sale_id as string,
      saleNumber: sale?.sale_number ?? "SALE",
      amount: Number(payment.amount),
      phone: phone ?? (payment.payer_phone as string | null) ?? undefined,
      requestedBy: userId,
      role,
    });

    return apiSuccess({
      payment_id: payment.id,
      started: outcome.started,
      message: outcome.message,
      checkout_request_id: outcome.checkout_request_id ?? null,
    });
  } catch (error) {
    return handleApiError(error, "mpesa-initiate");
  }
}
