/**
 * M-Pesa STK Push orchestration.
 *
 * Sequence (each step persisted so the attempt is always recoverable):
 *   1. load the pending payment attempt row created by checkout,
 *   2. validate the phone number,
 *   3. request a Daraja token and submit the STK Push,
 *   4. store MerchantRequestID / CheckoutRequestID against the attempt,
 *   5. return the customer message.
 *
 * A failure at any step marks the attempt failed and leaves the payment pending
 * or failed. It NEVER confirms the payment: only the callback may do that.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppRole } from "@sensei/shared";
import { rpc } from "@/lib/supabase/server";
import { getServerEnv } from "@/lib/env";
import {
  MpesaConfigurationError,
  MpesaRequestError,
  resolveDarajaConfig,
  sendStkPush,
} from "@/lib/payments/daraja";

export interface InitiateInput {
  supabase: SupabaseClient;
  paymentId: string;
  saleId: string;
  saleNumber: string;
  amount: number;
  phone?: string;
  requestedBy: string;
  role: AppRole;
}

export interface InitiateOutcome {
  started: boolean;
  message: string;
  checkout_request_id?: string;
}

function normalisePhone(input: string | undefined | null): string | null {
  if (!input) return null;
  const digits = String(input).replace(/\D/g, "");
  if (/^254[17]\d{8}$/.test(digits)) return digits;
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
  if (/^[17]\d{8}$/.test(digits)) return `254${digits}`;
  return null;
}

export async function initiateStkForPayment(input: InitiateInput): Promise<InitiateOutcome> {
  const phone = normalisePhone(input.phone);

  if (!phone) {
    return {
      started: false,
      message: "A valid Safaricom phone number is required before the M-Pesa prompt can be sent.",
    };
  }

  const env = getServerEnv();
  if (!env.mpesa.enabled) {
    return {
      started: false,
      message: "M-Pesa is disabled. Enable it in Business Settings and configure Daraja credentials.",
    };
  }

  let config;
  try {
    config = resolveDarajaConfig();
  } catch (error) {
    if (error instanceof MpesaConfigurationError) {
      console.error("[mpesa] configuration incomplete", { missing: error.missing });
      return {
        started: false,
        message:
          "M-Pesa is not fully configured on the server. Add the Daraja credentials and callback URL, then retry.",
      };
    }
    throw error;
  }

  try {
    const push = await sendStkPush(config, {
      phoneNumber: phone,
      amount: input.amount,
      accountReference: input.saleNumber,
      transactionDesc: `Payment ${input.saleNumber}`,
      paymentId: input.paymentId,
    });

    await rpc(input.supabase, "register_mpesa_stk_request", {
      p_payment_id: input.paymentId,
      p_merchant_request_id: push.MerchantRequestID,
      p_checkout_request_id: push.CheckoutRequestID,
      p_response_code: push.ResponseCode,
      p_response_description: push.ResponseDescription,
      p_raw_response: push.raw,
    });

    return {
      started: true,
      message: push.CustomerMessage,
      checkout_request_id: push.CheckoutRequestID,
    };
  } catch (error) {
    const message =
      error instanceof MpesaRequestError
        ? error.message
        : "Could not reach Safaricom. The customer may not have received a prompt.";

    console.error("[mpesa] STK push failed", {
      payment_id: input.paymentId,
      message,
      code: error instanceof MpesaRequestError ? error.errorCode : undefined,
    });

    // Record the failure so the sale can be retried or settled another way.
    try {
      await rpc(input.supabase, "mark_mpesa_stk_failed", {
        p_payment_id: input.paymentId,
        p_reason: message,
        p_raw_response: error instanceof MpesaRequestError ? error.raw ?? null : null,
      });
    } catch (persistError) {
      console.error("[mpesa] could not persist failure", {
        payment_id: input.paymentId,
        message: persistError instanceof Error ? persistError.message : String(persistError),
      });
    }

    return { started: false, message };
  }
}
