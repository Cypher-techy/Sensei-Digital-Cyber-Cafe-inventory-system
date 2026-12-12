/**
 * Environment access with explicit validation.
 *
 * Public values may be shipped to the browser; everything else is server-only.
 * Nothing here ever logs or returns a secret value.
 *
 * The Supabase URL is normalised to its origin before anyone uses it: the dashboard
 * displays the Data API address (`…/rest/v1/`), and `supabase-js` appends its own
 * `/rest/v1` and `/auth/v1` paths, so a pasted path produced
 * "Invalid path specified in request URL" (PGRST125) on every request.
 */
import {
  describeSupabaseUrlProblem,
  normalizeSupabaseUrl,
  supabaseUrlHint,
} from "@sensei/shared";

function readPublic(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

/** Key values are long base64/URL-safe strings; stray whitespace from a paste is common. */
function readKey(name: string): string | undefined {
  const value = readPublic(name);
  return value ? value.replace(/\s+/g, "") : undefined;
}

export const publicEnv = {
  supabaseUrl: normalizeSupabaseUrl(readPublic("NEXT_PUBLIC_SUPABASE_URL")),
  supabaseAnonKey: readKey("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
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
  const rawUrl = readPublic("NEXT_PUBLIC_SUPABASE_URL");
  const problem = describeSupabaseUrlProblem(rawUrl);

  // A path is harmless: it is stripped. A dashboard link or garbage is not usable, and
  // silently treating it as an API base would fail later with a misleading error.
  const unusable = problem === "not_a_url" || problem === "wrong_host";
  const supabaseUrl = unusable ? undefined : normalizeSupabaseUrl(rawUrl);
  const supabaseAnonKey = readKey("NEXT_PUBLIC_SUPABASE_ANON_KEY");

  if (!supabaseUrl) {
    throw new ConfigurationError(
      problem
        ? `NEXT_PUBLIC_SUPABASE_URL is not usable. ${supabaseUrlHint(problem)}`
        : "NEXT_PUBLIC_SUPABASE_URL is not set"
    );
  }
  if (!supabaseAnonKey) throw new ConfigurationError("NEXT_PUBLIC_SUPABASE_ANON_KEY is not set");

  const transactionType =
    (process.env.MPESA_TRANSACTION_TYPE ?? "CustomerBuyGoodsOnline").trim() === "CustomerPayBillOnline"
      ? "CustomerPayBillOnline"
      : "CustomerBuyGoodsOnline";

  return {
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceRoleKey: readKey("SUPABASE_SERVICE_ROLE_KEY"),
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

/**
 * Readiness report for the setup screen.
 *
 * This is the one place that tells an operator *everything* that is missing, not just
 * the two variables required to boot. Every entry is a variable name — never a value —
 * so the report is safe to render on a public page and safe to paste into a bug report.
 */
export type ReadinessLevel = "required" | "recommended" | "optional";

export interface ReadinessItem {
  key: string;
  label: string;
  level: ReadinessLevel;
  present: boolean;
  /** Why it matters, in plain language for the shop owner / installer. */
  detail: string;
}

export interface ReadinessReport {
  ready: boolean;
  items: ReadinessItem[];
  missingRequired: string[];
  missingRecommended: string[];
  /**
   * Set when NEXT_PUBLIC_SUPABASE_URL is present but malformed — the single most
   * common reason a "configured" deployment still fails with PGRST125.
   * The hint is a sentence to show the operator; it never contains a value.
   */
  supabaseUrlProblem: { problem: string; hint: string } | null;
}

export function getReadinessReport(): ReadinessReport {
  const has = (name: string) => Boolean(readPublic(name));

  const items: ReadinessItem[] = [
    {
      key: "NEXT_PUBLIC_SUPABASE_URL",
      label: "Supabase project URL",
      level: "required",
      present: has("NEXT_PUBLIC_SUPABASE_URL"),
      detail: "Every screen reads and writes through this project.",
    },
    {
      key: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      label: "Supabase anon key",
      level: "required",
      present: has("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
      detail: "Public client key. Row level security keeps it safe in the browser.",
    },
    {
      key: "SUPABASE_SERVICE_ROLE_KEY",
      label: "Supabase service-role key",
      level: "required",
      present: has("SUPABASE_SERVICE_ROLE_KEY"),
      detail: "Server only. Needed by receipts, the M-Pesa callback and the notification worker.",
    },
    {
      key: "NEXT_PUBLIC_SITE_URL",
      label: "Canonical site URL",
      level: "recommended",
      present: has("NEXT_PUBLIC_SITE_URL"),
      detail: "Used for the QR code on receipts and for password reset links.",
    },
    {
      key: "CRON_SECRET",
      label: "Cron secret",
      level: "recommended",
      present: has("CRON_SECRET"),
      detail: "Protects the background jobs that expire held sales and send alerts.",
    },
    {
      key: "MPESA_ENABLED",
      label: "M-Pesa credentials",
      level: "optional",
      present: Boolean(
        process.env.MPESA_ENABLED?.toLowerCase() === "true" &&
          readPublic("MPESA_CONSUMER_KEY") &&
          readPublic("MPESA_CONSUMER_SECRET") &&
          readPublic("MPESA_SHORTCODE") &&
          readPublic("MPESA_PASSKEY") &&
          readPublic("MPESA_CALLBACK_URL")
      ),
      detail: "Only needed for Lipa na M-Pesa. The till runs on cash, card and credit without it.",
    },
    {
      key: "EXPO_ACCESS_TOKEN",
      label: "Expo push token",
      level: "optional",
      present: has("EXPO_ACCESS_TOKEN"),
      detail: "Required for owner alerts to reach the Android app with enhanced push security.",
    },
  ];

  const missingRequired = items.filter((item) => item.level === "required" && !item.present).map((item) => item.key);
  const missingRecommended = items
    .filter((item) => item.level === "recommended" && !item.present)
    .map((item) => item.key);

  const urlProblem = describeSupabaseUrlProblem(readPublic("NEXT_PUBLIC_SUPABASE_URL"));

  return {
    // A URL that cannot be reduced to an origin is as blocking as a missing one.
    ready: missingRequired.length === 0 && urlProblem !== "not_a_url" && urlProblem !== "wrong_host",
    items,
    missingRequired,
    missingRecommended,
    supabaseUrlProblem: urlProblem
      ? { problem: urlProblem, hint: supabaseUrlHint(urlProblem) }
      : null,
  };
}
