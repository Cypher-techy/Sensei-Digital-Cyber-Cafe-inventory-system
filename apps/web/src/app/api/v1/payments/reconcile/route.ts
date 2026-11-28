/**
 * POST /api/v1/payments/reconcile
 *
 * Queries Safaricom (STK Query) for a payment attempt with no callback and
 * applies the authoritative result. Manager and above only.
 *
 * Reconciliation is the only automated path besides a callback that can confirm
 * a payment, and it records the attempt in audit logs.
 */
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { clientKey, enforceRateLimit } from "@/lib/api/rate-limit";
import { rpc } from "@/lib/supabase/server";
import { queryStkStatus, resolveDarajaConfig, MpesaConfigurationError } from "@/lib/payments/daraja";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({ attempt_id: z.string().uuid() });

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager"]);
    enforceRateLimit(clientKey(request, "reconcile", userId), 20, 60_000);

    const { attempt_id } = schema.parse(await readJson(request));

    const { data: attempt, error } = await supabase
      .from("payment_attempts")
      .select("id, status, checkout_request_id, payment_id, amount")
      .eq("id", attempt_id)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!attempt) throw new Error("Payment attempt not found");

    if (!attempt.checkout_request_id) {
      throw new Error("This attempt never reached Safaricom, so there is nothing to reconcile.");
    }

    if (attempt.status === "confirmed") {
      return apiSuccess({ result: { already_confirmed: true, attempt_id } });
    }

    let config;
    try {
      config = resolveDarajaConfig();
    } catch (error) {
      if (error instanceof MpesaConfigurationError) throw error;
      throw error;
    }

    const query = await queryStkStatus(config, attempt.checkout_request_id as string);

    if (query.ResultCode === undefined) {
      // Safaricom has no final result yet (still processing).
      return apiSuccess({
        result: {
          confirmed: false,
          pending: true,
          result_description: query.ResponseDescription,
          attempt_id,
        },
        message: "Safaricom is still processing this request. Try again shortly.",
      });
    }

    const resultCode = Number.parseInt(query.ResultCode, 10);

    const applied = await rpc<Record<string, unknown>>(supabase, "reconcile_payment_attempt", {
      p_attempt_id: attempt_id,
      p_result_code: resultCode,
      p_result_description: query.ResultDesc ?? query.ResponseDescription,
      p_receipt_number: (query.raw as { MpesaReceiptNumber?: string })?.MpesaReceiptNumber ?? null,
      p_amount: attempt.amount,
      p_transaction_time: null,
    });

    return apiSuccess({ result: applied, raw: query.raw });
  } catch (error) {
    return handleApiError(error, "payments-reconcile");
  }
}
