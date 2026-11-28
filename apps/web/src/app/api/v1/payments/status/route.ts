/**
 * GET /api/v1/payments/status
 *
 * Authoritative payment state for polling POS/receipt screens. Returns only
 * database state: a pending M-Pesa attempt is always reported as pending.
 */
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";
import { paymentStatusQuerySchema } from "@sensei/shared";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession();
    const url = new URL(request.url);

    const parsed = paymentStatusQuerySchema.parse({
      payment_id: url.searchParams.get("payment_id") ?? undefined,
      sale_id: url.searchParams.get("sale_id") ?? undefined,
      checkout_request_id: url.searchParams.get("checkout_request_id") ?? undefined,
    });

    if (!parsed.payment_id && !parsed.sale_id && !parsed.checkout_request_id) {
      throw new Error("Provide payment_id, sale_id or checkout_request_id");
    }

    let query = supabase
      .from("payments")
      .select(
        "id, payment_number, sale_id, method, status, amount, provider_reference, payer_phone, confirmed_at, failure_reason, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(1);

    if (parsed.payment_id) query = query.eq("id", parsed.payment_id);
    if (parsed.sale_id) query = query.eq("sale_id", parsed.sale_id);

    if (parsed.checkout_request_id) {
      const { data: attempt } = await supabase
        .from("payment_attempts")
        .select("payment_id")
        .eq("checkout_request_id", parsed.checkout_request_id)
        .maybeSingle();

      if (!attempt) {
        return apiSuccess({ payment: null, attempt: null, settled: false });
      }
      query = query.eq("id", attempt.payment_id as string);
    }

    const { data: payment, error } = await query.maybeSingle();
    if (error) throw new Error(error.message);

    if (!payment) {
      return apiSuccess({ payment: null, attempt: null, settled: false });
    }

    const { data: attempt } = await supabase
      .from("payment_attempts")
      .select(
        "id, status, phone_number, merchant_request_id, checkout_request_id, mpesa_receipt_number, result_code, result_description, callback_received_at, confirmed_at, query_count"
      )
      .eq("payment_id", payment.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: sale } = await supabase
      .from("sales")
      .select("status, payment_status, amount_paid, amount_due, total")
      .eq("id", payment.sale_id)
      .maybeSingle();

    return apiSuccess({
      payment,
      attempt: attempt ?? null,
      sale_status: sale?.status ?? null,
      payment_status: sale?.payment_status ?? null,
      settled: payment.status === "successful",
    });
  } catch (error) {
    return handleApiError(error, "payments-status");
  }
}
