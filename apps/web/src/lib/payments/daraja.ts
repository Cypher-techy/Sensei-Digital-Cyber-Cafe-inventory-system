/**
 * Safaricom Daraja — Buy Goods (CustomerBuyGoodsOnline) STK Push.
 *
 * Hard rules implemented here:
 *   * Credentials never leave the server.
 *   * Tokens are cached until shortly before expiry.
 *   * A successful HTTP response from Daraja means "prompt sent", NOT "paid".
 *     Nothing in this file marks a payment as successful.
 *   * Every request/response pair is returned so the caller can persist it for
 *     audit and reconciliation.
 *
 * Buy Goods uses the Till (Shortcode) as BusinessShortCode and the same value
 * as PartyB. PayBill would instead require a separate account reference, so the
 * two configurations are never mixed.
 */
import { getServerEnv, isMpesaConfigured, missingMpesaSettings } from "@/lib/env";

export interface DarajaConfig {
  environment: "sandbox" | "production";
  consumerKey: string;
  consumerSecret: string;
  shortcode: string;
  passkey: string;
  callbackUrl: string;
  transactionType: "CustomerBuyGoodsOnline" | "CustomerPayBillOnline";
}

export class MpesaConfigurationError extends Error {
  readonly missing: string[];

  constructor(missing: string[]) {
    super(
      missing.length > 0
        ? `M-Pesa is not fully configured. Missing: ${missing.join(", ")}`
        : "M-Pesa is disabled or not configured."
    );
    this.name = "MpesaConfigurationError";
    this.missing = missing;
  }
}

export class MpesaRequestError extends Error {
  readonly statusCode?: number;
  readonly errorCode?: string;
  readonly raw?: unknown;

  constructor(message: string, statusCode?: number, errorCode?: string, raw?: unknown) {
    super(message);
    this.name = "MpesaRequestError";
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.raw = raw;
  }
}

export function resolveDarajaConfig(): DarajaConfig {
  const env = getServerEnv();

  if (!isMpesaConfigured(env)) {
    throw new MpesaConfigurationError(env.mpesa.enabled ? missingMpesaSettings(env) : []);
  }

  return {
    environment: env.mpesa.environment,
    consumerKey: env.mpesa.consumerKey!,
    consumerSecret: env.mpesa.consumerSecret!,
    shortcode: env.mpesa.shortcode!,
    passkey: env.mpesa.passkey!,
    callbackUrl: env.mpesa.callbackUrl!,
    transactionType: env.mpesa.transactionType,
  };
}

function baseUrl(environment: "sandbox" | "production"): string {
  // Safaricom endpoints. Kept in one place so a switch to the new host is trivial.
  return environment === "production"
    ? "https://api.safaricom.co.ke"
    : "https://sandbox.safaricom.co.ke";
}

/** Daraja timestamps are Africa/Nairobi local time as YYYYMMDDHHmmss. */
export function darajaTimestamp(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}${get("month")}${get("day")}${get("hour")}${get("minute")}${get("second")}`;
}

export interface StkPassword {
  password: string;
  timestamp: string;
}

/** base64(Shortcode + Passkey + Timestamp) exactly as Daraja requires. */
export async function buildStkPassword(
  shortcode: string,
  passkey: string,
  timestamp: string
): Promise<StkPassword> {
  const raw = `${shortcode}${passkey}${timestamp}`;
  const bytes = new TextEncoder().encode(raw);

  if (typeof btoa === "function") {
    let binary = "";
    bytes.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    return { password: btoa(binary), timestamp };
  }

  const nodeBuffer = await import("node:buffer");
  return { password: nodeBuffer.Buffer.from(bytes).toString("base64"), timestamp };
}

// ---------------------------------------------------------------------------
// OAuth
// ---------------------------------------------------------------------------
interface TokenCacheEntry {
  token: string;
  expiresAt: number;
}

const tokenCache = new Map<string, TokenCacheEntry>();

export async function getDarajaAccessToken(config: DarajaConfig): Promise<string> {
  const cacheKey = `${config.environment}:${config.consumerKey}`;
  const cached = tokenCache.get(cacheKey);
  const now = Date.now();

  if (cached && cached.expiresAt > now + 30_000) {
    return cached.token;
  }

  const credentials = btoa(`${config.consumerKey}:${config.consumerSecret}`);

  const response = await fetch(
    `${baseUrl(config.environment)}/oauth/v1/generate?grant_type=client_credentials`,
    {
      method: "GET",
      headers: {
        Authorization: `Basic ${credentials}`,
        Accept: "application/json",
      },
      cache: "no-store",
    }
  );

  const body = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: string;
    errorCode?: string;
    errorMessage?: string;
  };

  if (!response.ok || !body.access_token) {
    throw new MpesaRequestError(
      body.errorMessage ?? "Could not authenticate with Safaricom Daraja. Check the consumer key and secret.",
      response.status,
      body.errorCode,
      body
    );
  }

  const expiresInSeconds = Number.parseInt(body.expires_in ?? "3599", 10);
  tokenCache.set(cacheKey, {
    token: body.access_token,
    expiresAt: now + expiresInSeconds * 1000,
  });

  return body.access_token;
}

// ---------------------------------------------------------------------------
// STK Push
// ---------------------------------------------------------------------------
export interface StkPushRequest {
  phoneNumber: string; // 2547XXXXXXXX
  amount: number;
  accountReference: string;
  transactionDesc: string;
  paymentId?: string;
}

export interface StkPushSuccess {
  MerchantRequestID: string;
  CheckoutRequestID: string;
  ResponseCode: string;
  ResponseDescription: string;
  CustomerMessage: string;
  raw: unknown;
  request: {
    BusinessShortCode: string;
    TransactionType: string;
    Amount: number;
    PartyA: string;
    PartyB: string;
    PhoneNumber: string;
    CallBackURL: string;
    AccountReference: string;
    TransactionDesc: string;
    Timestamp: string;
  };
}

export async function sendStkPush(config: DarajaConfig, input: StkPushRequest): Promise<StkPushSuccess> {
  const token = await getDarajaAccessToken(config);
  const timestamp = darajaTimestamp();
  const { password } = await buildStkPassword(config.shortcode, config.passkey, timestamp);

  const amount = Math.max(1, Math.round(input.amount));

  const payload = {
    BusinessShortCode: config.shortcode,
    // Buy Goods: the till number is both the shortcode and PartyB.
    TransactionType: config.transactionType,
    Amount: amount,
    PartyA: input.phoneNumber,
    PartyB: config.shortcode,
    PhoneNumber: input.phoneNumber,
    CallBackURL: config.callbackUrl,
    AccountReference: input.accountReference.slice(0, 12),
    TransactionDesc: input.transactionDesc.slice(0, 60),
    Password: password,
    Timestamp: timestamp,
  };

  const response = await fetch(`${baseUrl(config.environment)}/mpesa/stkpush/v1/processrequest`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;

  const responseCode = String(body.ResponseCode ?? "");
  if (!response.ok || responseCode !== "0") {
    return Promise.reject(
      new MpesaRequestError(
        String(body.errorMessage ?? body.ResponseDescription ?? "Safaricom rejected the payment request."),
        response.status,
        String(body.errorCode ?? responseCode ?? "unknown"),
        body
      )
    );
  }

  return {
    MerchantRequestID: String(body.MerchantRequestID ?? ""),
    CheckoutRequestID: String(body.CheckoutRequestID ?? ""),
    ResponseCode: responseCode,
    ResponseDescription: String(body.ResponseDescription ?? ""),
    CustomerMessage: String(body.CustomerMessage ?? "Enter your M-Pesa PIN to complete the payment."),
    raw: body,
    request: {
      BusinessShortCode: payload.BusinessShortCode,
      TransactionType: payload.TransactionType,
      Amount: payload.Amount,
      PartyA: payload.PartyA,
      PartyB: payload.PartyB,
      PhoneNumber: payload.PhoneNumber,
      CallBackURL: payload.CallBackURL,
      AccountReference: payload.AccountReference,
      TransactionDesc: payload.TransactionDesc,
      Timestamp: payload.Timestamp,
    },
  };
}

// ---------------------------------------------------------------------------
// STK Query (reconciliation)
// ---------------------------------------------------------------------------
export interface StkQueryResult {
  ResponseCode: string;
  ResponseDescription: string;
  MerchantRequestID?: string;
  CheckoutRequestID?: string;
  ResultCode?: string;
  ResultDesc?: string;
  raw: unknown;
}

export async function queryStkStatus(config: DarajaConfig, checkoutRequestId: string): Promise<StkQueryResult> {
  const token = await getDarajaAccessToken(config);
  const timestamp = darajaTimestamp();
  const { password } = await buildStkPassword(config.shortcode, config.passkey, timestamp);

  const response = await fetch(`${baseUrl(config.environment)}/mpesa/stkpushquery/v1/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      BusinessShortCode: config.shortcode,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    }),
    cache: "no-store",
  });

  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;

  return {
    ResponseCode: String(body.ResponseCode ?? ""),
    ResponseDescription: String(body.ResponseDescription ?? body.errorMessage ?? ""),
    MerchantRequestID: body.MerchantRequestID ? String(body.MerchantRequestID) : undefined,
    CheckoutRequestID: body.CheckoutRequestID ? String(body.CheckoutRequestID) : undefined,
    ResultCode: body.ResultCode !== undefined ? String(body.ResultCode) : undefined,
    ResultDesc: body.ResultDesc ? String(body.ResultDesc) : undefined,
    raw: body,
  };
}

/**
 * Validates an inbound callback as far as Safaricom allows.
 *
 * Daraja does not sign callbacks, so defence in depth is:
 *   1. the endpoint is unguessable HTTPS and only accepts POST,
 *   2. the CheckoutRequestID must match a payment attempt this system created,
 *   3. the amount and receipt are re-validated inside the database function,
 *   4. an optional shared secret / IP allowlist can be enforced by the caller.
 */
export function extractCallbackCore(payload: unknown): {
  checkoutRequestId: string | null;
  merchantRequestId: string | null;
  resultCode: number | null;
  resultDesc: string | null;
  amount: number | null;
  receipt: string | null;
  phone: string | null;
} {
  const stk = (payload as { Body?: { stkCallback?: Record<string, unknown> } })?.Body?.stkCallback;
  if (!stk) {
    return { checkoutRequestId: null, merchantRequestId: null, resultCode: null, resultDesc: null, amount: null, receipt: null, phone: null };
  }

  const items = (stk.CallbackMetadata as { Item?: Array<{ Name: string; Value: unknown }> } | undefined)?.Item ?? [];
  const find = (name: string) => items.find((item) => item.Name === name)?.Value;

  return {
    checkoutRequestId: stk.CheckoutRequestID ? String(stk.CheckoutRequestID) : null,
    merchantRequestId: stk.MerchantRequestID ? String(stk.MerchantRequestID) : null,
    resultCode: stk.ResultCode !== undefined ? Number(stk.ResultCode) : null,
    resultDesc: stk.ResultDesc ? String(stk.ResultDesc) : null,
    amount: find("Amount") !== undefined ? Number(find("Amount")) : null,
    receipt: find("MpesaReceiptNumber") ? String(find("MpesaReceiptNumber")) : null,
    phone: find("PhoneNumber") ? String(find("PhoneNumber")) : null,
  };
}
