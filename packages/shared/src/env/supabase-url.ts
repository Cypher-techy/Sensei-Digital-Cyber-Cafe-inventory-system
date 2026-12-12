/**
 * Supabase URL normalisation.
 *
 * Supabase's dashboard shows the *Data API* address (`https://<ref>.supabase.co/rest/v1/`)
 * more prominently than the project URL, so it is the value people paste into
 * `NEXT_PUBLIC_SUPABASE_URL`. `supabase-js` appends `/rest/v1/…` and `/auth/v1/…` to
 * whatever it is given, so a path on the end produces
 * `https://<ref>.supabase.co/rest/v1/rest/v1/sales` and the API answers **PGRST125,
 * "Invalid path specified in request URL"** — which surfaces as a failed sign-in on a
 * deployment whose variables look plausible.
 *
 * The project's API root is always the URL *origin*, so that is what every client gets.
 * Trailing slashes, `/rest/v1`, `/auth/v1` and stray whitespace are all accepted
 * silently; a value that cannot be reduced to an origin is rejected with a message that
 * says what to paste instead.
 *
 * Shared by the web app (server, browser, middleware), the seed script and the
 * readiness report, so all of them agree on what a valid value looks like.
 */

/** Never throws: returns undefined for anything that is not an absolute http(s) URL. */
export function normalizeSupabaseUrl(value: string | undefined | null): string | undefined {
  if (typeof value !== "string") return undefined;

  const trimmed = value.trim().replace(/^["'<]+|["'>]+$/g, "").trim();
  if (trimmed.length === 0) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
  if (!parsed.hostname || !parsed.hostname.includes(".")) return undefined;

  // Drop any path, query or hash: clients add their own /rest/v1 or /auth/v1.
  return parsed.origin;
}

/**
 * Why a value was rejected, for the setup screen. Returns null when the value is fine
 * (or absent — absence is reported separately as "missing").
 *
 * The distinction matters: `https://<ref>.supabase.co/rest/v1/` is *usable* now, but the
 * operator should still fix it; `https://supabase.com/dashboard/project/<ref>` is not
 * usable at all and says so.
 */
export type SupabaseUrlProblem = "not_a_url" | "wrong_host" | "has_path";

export function describeSupabaseUrlProblem(value: string | undefined | null): SupabaseUrlProblem | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;

  const normalized = normalizeSupabaseUrl(value);
  if (!normalized) return "not_a_url";

  // A dashboard link, not an API endpoint.
  if (/supabase\.(com|io|net)$/i.test(new URL(normalized).hostname)) return "wrong_host";

  const raw = value.trim();
  try {
    const parsed = new URL(raw);
    const path = parsed.pathname.replace(/\/+$/, "");
    if (path.length > 0 || parsed.search.length > 0 || parsed.hash.length > 0) return "has_path";
  } catch {
    return "not_a_url";
  }

  return null;
}

/** Operator-facing hint for a problem, with the exact shape that is wanted. */
export function supabaseUrlHint(problem: SupabaseUrlProblem): string {
  switch (problem) {
    case "has_path":
      return (
        "This value carries a path (for example /rest/v1/). This build strips it and uses only "
        + "the host, so requests work — but paste the plain project URL, https://<ref>.supabase.co, "
        + "so older builds and other tools in the ecosystem are not broken by it."
      );
    case "wrong_host":
      return "This looks like the Supabase dashboard link. Use the API project URL instead: https://<ref>.supabase.co (Project Settings → API → Project URL).";
    default:
      return "This is not a valid URL. It should look like https://<ref>.supabase.co — copy it from Project Settings → API → Project URL.";
  }
}

/**
 * Translates a Supabase/GoTrue error into something an operator can act on.
 *
 * Transport and configuration failures were previously shown verbatim, so the operator
 * saw "Invalid path specified in request URL" (PGRST125) — correct, but it names the
 * symptom rather than the cause. Raw provider text also leaks infrastructure detail
 * into the UI.
 *
 * Anything unrecognised is returned unchanged: guessing would be worse than the truth.
 */
export type TransportErrorKey =
  | "url_has_path"
  | "url_wrong_host"
  | "url_invalid"
  | "network"
  | "rate_limited"
  | "provider";

export interface TransportErrorExplanation {
  key: TransportErrorKey;
  /** Sentence(s) to show the person at the counter. Never contains configuration values. */
  message: string;
  /** True when no retry can succeed until the deployment configuration is fixed. */
  configuration: boolean;
}

/** GoTrue/PGRST125 signatures plus the fetch failure supabase-js raises on a bad host. */
export function explainSupabaseError(
  error: { message?: string; code?: string; status?: number } | string | null | undefined
): TransportErrorExplanation | null {
  const message = typeof error === "string" ? error : (error?.message ?? "");
  const code = typeof error === "string" ? undefined : error?.code;
  const status = typeof error === "string" ? undefined : error?.status;

  // Nothing to go on: no message, no code, no status.
  if (message.length === 0 && !code && status === undefined) return null;

  // PGRST125 / "Invalid path specified in request URL": the base URL has a path on it.
  if (/invalid path specified in request url/i.test(message) || code === "PGRST125") {
    return {
      key: "url_has_path",
      configuration: true,
      message:
        "This deployment's Supabase address is wrong, so no request can succeed. "
        + "NEXT_PUBLIC_SUPABASE_URL must be the project URL (https://<ref>.supabase.co), "
        + "not the /rest/v1/ Data API address. Fix it in the host's environment settings and redeploy.",
    };
  }

  // supabase-js raises this when the host does not exist or is not a Supabase project.
  if (/failed to fetch|networkerror|enotfound|getaddrinfo|econnrefused|fetch failed/i.test(message)) {
    return {
      key: "network",
      configuration: true,
      message:
        "The app could not reach Supabase. NEXT_PUBLIC_SUPABASE_URL may point at the wrong "
        + "project, or the device is offline. Check the variable and the connection, then try again.",
    };
  }

  if (/invalid url|failed to parse url/i.test(message)) {
    return {
      key: "url_invalid",
      configuration: true,
      message:
        "NEXT_PUBLIC_SUPABASE_URL is not a valid URL. It should look like "
        + "https://<ref>.supabase.co (Project Settings → API → Project URL).",
    };
  }

  if (status === 429 || /too many requests|rate limit/i.test(message)) {
    return {
      key: "rate_limited",
      configuration: false,
      message: "Too many attempts. Wait a minute, then try again.",
    };
  }

  if (/project not found|no such project|invalid api key|invalid apikey/i.test(message)) {
    return {
      key: "provider",
      configuration: true,
      message:
        "Supabase rejected this deployment's credentials. Check NEXT_PUBLIC_SUPABASE_URL and "
        + "NEXT_PUBLIC_SUPABASE_ANON_KEY against Project Settings → API.",
    };
  }

  return null;
}

/** Convenience wrapper: the explanation when one exists, otherwise the original text. */
export function friendlyAuthError(
  error: { message?: string; code?: string; status?: number } | string | null | undefined
): string {
  const explanation = explainSupabaseError(error);
  if (explanation) return explanation.message;
  return typeof error === "string" ? error : (error?.message ?? "Something went wrong. Please try again.");
}

/** True when the failure is deployment configuration, not the person typing. */
export function isConfigurationError(
  error: { message?: string; code?: string; status?: number } | string | null | undefined
): boolean {
  return explainSupabaseError(error)?.configuration ?? false;
}
