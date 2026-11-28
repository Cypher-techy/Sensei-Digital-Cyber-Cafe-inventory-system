/**
 * POST /api/v1/auth/session/refresh
 *
 * Rotates an Expo session without asking the cashier to type their password again
 * when they open the app the next morning. The refresh token is held in Android's
 * Keystore (expo-secure-store) and posted to this route; Supabase decides whether it
 * is still valid, so revocation on sign-out is immediate and authoritative.
 */
import { z } from "zod";
import { apiError, apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { clientKey, enforceRateLimit, RateLimitError } from "@/lib/api/rate-limit";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { tryGetServerEnv } from "@/lib/env";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const bodySchema = z.object({
  refresh_token: z.string().min(10).max(4096),
});

export async function POST(request: Request) {
  try {
    // Refresh tokens rotate; a modest ceiling stops a stolen token being farmed.
    enforceRateLimit(clientKey(request, "auth-refresh"), 30, 60_000);

    if (!tryGetServerEnv().ok) {
      return apiError(503, "not_configured", "This deployment has not been connected to Supabase yet.");
    }

    const input = bodySchema.parse(await readJson(request));
    const client = createServiceRoleClient();

    const { data, error } = await client.auth.refreshSession({ refresh_token: input.refresh_token });

    if (error || !data.session) {
      return apiError(401, "unauthenticated", "Your session has expired. Please sign in again.");
    }

    const { data: profile } = await client
      .from("profiles")
      .select("id, full_name, email, phone, role, status, must_change_password")
      .eq("id", data.user?.id ?? "")
      .maybeSingle();

    if (!profile || profile.status !== "active") {
      // A suspended employee must not be able to keep a session alive by refreshing.
      return apiError(403, "account_inactive", "This account is no longer active. Please speak to the owner.");
    }

    return apiSuccess({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_at: data.session.expires_at ?? null,
      token_type: "bearer",
      profile,
    });
  } catch (error) {
    if (error instanceof RateLimitError) {
      return apiError(429, "rate_limited", "Too many requests. Wait a moment and try again.");
    }
    return handleApiError(error, "auth-session-refresh");
  }
}
