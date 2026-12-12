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
      return "This value has a path (for example /rest/v1/). It works, because only the host is used, but paste the plain project URL: https://<ref>.supabase.co";
    case "wrong_host":
      return "This looks like the Supabase dashboard link. Use the API project URL instead: https://<ref>.supabase.co (Project Settings → API → Project URL).";
    default:
      return "This is not a valid URL. It should look like https://<ref>.supabase.co — copy it from Project Settings → API → Project URL.";
  }
}
