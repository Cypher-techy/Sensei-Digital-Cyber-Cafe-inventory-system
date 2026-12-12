/**
 * POST /api/v1/payments/callback/mpesa
 *
 * Public Safaricom Daraja STK callback endpoint.
 *
 * Security model:
 *   * POST only, no cookies, no caching.
 *   * The body is stored raw for audit before any business logic runs.
 *   * Matching, amount verification, receipt uniqueness and idempotency are
 *     enforced inside process_mpesa_callback() in the database.
 *   * An optional MPESA_CALLBACK_SECRET (query string or header) can be required
 *     to reject arbitrary traffic; Safaricom allows a URL with a query token.
 *   * Safaricom requires a 200 response with a ResultCode body. We always answer
 *     that shape, even for duplicates, so it does not retry indefinitely.
 */
import { NextResponse } from "next/server";
import { createServiceRoleClient, rpc } from "@/lib/supabase/server";
import { dispatchNotifications } from "@/lib/notifications/dispatch";
import { getServerEnv } from "@/lib/env";
import { extractCallbackCore } from "@/lib/payments/daraja";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function ack(resultCode: number, resultDesc: string) {
  return NextResponse.json(
    { ResultCode: resultCode, ResultDesc: resultDesc },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
  const receivedAt = new Date().toISOString();
  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    return ack(1, "Invalid payload");
  }

  const core = extractCallbackCore(payload);

  if (!core.checkoutRequestId || core.resultCode === null) {
    console.warn("[mpesa:callback] malformed payload", { receivedAt });
    return ack(1, "Malformed callback");
  }

  // Optional shared-secret gate (defence in depth, not a signature).
  const env = (() => {
    try {
      return getServerEnv();
    } catch {
      return null;
    }
  })();

  if (env?.mpesa.callbackSecret) {
    const url = new URL(request.url);
    const provided = url.searchParams.get("token") ?? request.headers.get("x-callback-secret");
    if (provided !== env.mpesa.callbackSecret) {
      console.warn("[mpesa:callback] rejected: bad callback secret", {
        ip: request.headers.get("x-forwarded-for"),
      });
      return ack(1, "Unauthorized");
    }
  }

  try {
    const client = createServiceRoleClient();

    const sourceIp =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? request.headers.get("x-real-ip") ?? null;

    const result = await rpc<{
      success?: boolean;
      duplicate?: boolean;
      matched?: boolean;
      payment_id?: string;
      receipt?: string;
      amount?: number;
      already_confirmed?: boolean;
    }>(client, "process_mpesa_callback", {
      p_payload: payload,
      p_source_ip: sourceIp,
      p_verified: true,
    });

    console.info("[mpesa:callback] processed", {
      checkout_request_id: core.checkoutRequestId,
      result_code: core.resultCode,
      duplicate: result?.duplicate ?? false,
      matched: result?.matched ?? true,
    });

    // A confirmed M-Pesa payment is the alert the owner cares about most: send it
    // before acknowledging, so the phone lights up when the money lands. A duplicate
    // callback produces no new event, so this is cheap on retries.
    await dispatchNotifications("payment.callback");

    // Always acknowledge: a non-200 causes Safaricom to retry the same callback.
    return ack(0, "Accepted");
  } catch (error) {
    console.error("[mpesa:callback] processing error", {
      checkout_request_id: core.checkoutRequestId,
      result_code: core.resultCode,
      message: error instanceof Error ? error.message : String(error),
    });

    // Acknowledging prevents unbounded retries; the attempt stays pending and
    // the reconciliation job (stkpushquery) will resolve it authoritatively.
    return ack(0, "Accepted for reconciliation");
  }
}

export async function GET() {
  return NextResponse.json(
    { error: { code: "method_not_allowed", message: "Use POST for Daraja callbacks." } },
    { status: 405 }
  );
}
