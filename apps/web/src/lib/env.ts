/**
 * Environment access with explicit validation.
 *
 * Public values may be shipped to the browser; everything else is server-only.
 * Nothing here ever logs or returns a secret value.
 */

function readPublic(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

export const publicEnv = {
  supabaseUrl: readPublic("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: readPublic("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  appName: readPublic("NEXT_PUBLIC_APP_NAME") ?? "Sensei Digital Cyber Cafe",
  siteUrl: readPublic("NEXT_PUBLIC_SITE_URL"),
};

/** True when the browser/SSR bundle has enough configuration to run. */
export const isConfigured = Boolean(publicEnv.supabaseUrl && publicEnv.supabaseAnonKey);

export interface ServerEnv {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey?: string;
  mpesa: {
    enabled: boolean;
    environment: "sandbox" | "production";
    consumerKey?: string;
    consumerSecret?: string;
    shortcode?: string;
    passkey?: string;
    callbackUrl?: string;
    transactionType: "CustomerBuyGoodsOnline" | "CustomerPayBillOnline";
    callbackSecret?: string;
  };
  expoAccessToken?: string;
  sentryDsn?: string;
  cronSecret?: string;
  appUrl?: string;
}

export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigurationError";
  }
}

/** Reads and validates the server environment. Throws on missing required values. */
export function getServerEnv(): ServerEnv {
  const supabaseUrl = readPublic("NEXT_PUBLIC_SUPABASE_URL");
  const supabaseAnonKey = readPublic("NEXT_PUBLIC_SUPABASE_ANON_KEY");

  if (!supabaseUrl) throw new ConfigurationError("NEXT_PUBLIC_SUPABASE_URL is not set");
  if (!supabaseAnonKey) throw new ConfigurationError("NEXT_PUBLIC_SUPABASE_ANON_KEY is not set");

  const transactionType =
    (process.env.MPESA_TRANSACTION_TYPE ?? "CustomerBuyGoodsOnline").trim() === "CustomerPayBillOnline"
      ? "CustomerPayBillOnline"
      : "CustomerBuyGoodsOnline";

  return {
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceRoleKey: readPublic("SUPABASE_SERVICE_ROLE_KEY"),
    mpesa: {
      enabled: (process.env.MPESA_ENABLED ?? "false").toLowerCase() === "true",
      environment: (process.env.MPESA_ENVIRONMENT ?? "sandbox").toLowerCase() === "production" ? "production" : "sandbox",
      consumerKey: readPublic("MPESA_CONSUMER_KEY"),
      consumerSecret: readPublic("MPESA_CONSUMER_SECRET"),
      shortcode: readPublic("MPESA_SHORTCODE"),
      passkey: readPublic("MPESA_PASSKEY"),
      callbackUrl: readPublic("MPESA_CALLBACK_URL"),
      transactionType,
      callbackSecret: readPublic("MPESA_CALLBACK_SECRET"),
    },
    expoAccessToken: readPublic("EXPO_ACCESS_TOKEN"),
    sentryDsn: readPublic("SENTRY_DSN"),
    cronSecret: readPublic("CRON_SECRET"),
    appUrl:
      readPublic("NEXT_PUBLIC_SITE_URL") ??
      (readPublic("VERCEL_PROJECT_PRODUCTION_URL")
        ? `https://${readPublic("VERCEL_PROJECT_PRODUCTION_URL")}`
        : undefined),
  };
}

/** Non-throwing variant used by pages that must render a setup screen instead. */
export function tryGetServerEnv(): { ok: true; env: ServerEnv } | { ok: false; missing: string[] } {
  try {
    return { ok: true, env: getServerEnv() };
  } catch {
    const missing: string[] = [];
    if (!readPublic("NEXT_PUBLIC_SUPABASE_URL")) missing.push("NEXT_PUBLIC_SUPABASE_URL");
    if (!readPublic("NEXT_PUBLIC_SUPABASE_ANON_KEY")) missing.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");
    return { ok: false, missing };
  }
}

export function isMpesaConfigured(env: ServerEnv): boolean {
  return Boolean(
    env.mpesa.enabled &&
      env.mpesa.consumerKey &&
      env.mpesa.consumerSecret &&
      env.mpesa.shortcode &&
      env.mpesa.passkey &&
      env.mpesa.callbackUrl
  );
}

export function missingMpesaSettings(env: ServerEnv): string[] {
  const required: Array<[string, string | undefined]> = [
    ["MPESA_CONSUMER_KEY", env.mpesa.consumerKey],
    ["MPESA_CONSUMER_SECRET", env.mpesa.consumerSecret],
    ["MPESA_SHORTCODE", env.mpesa.shortcode],
    ["MPESA_PASSKEY", env.mpesa.passkey],
    ["MPESA_CALLBACK_URL", env.mpesa.callbackUrl],
  ];
  return required.filter(([, value]) => !value).map(([key]) => key);
}
