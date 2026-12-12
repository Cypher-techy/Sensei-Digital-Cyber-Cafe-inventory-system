/**
 * POST /api/v1/auth/session
 *
 * Exchanges email + password for a Supabase session on behalf of the Expo app.
 *
 * Why this exists: the Android build stores its session with Expo SecureStore and
 * sends `Authorization: Bearer <access_token>` to the same `/api/v1` routes the
 * web app uses. The token is minted here, server-side, so the mobile client never
 * needs a service-role key and never talks to Postgres directly.
 *
 * The response is deliberately minimal: tokens plus the caller's role. It is
 * marked no-store and never cached by a CDN.
 */
import { z } from "zod";
import { signInSchema } from "@sensei/shared";
import { apiError, apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { clientKey, enforceRateLimit, RateLimitError } from "@/lib/api/rate-limit";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { tryGetServerEnv } from "@/lib/env";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const bodySchema = signInSchema.extend({
  device_name: z.string().trim().max(120).optional(),
});

export async function POST(request: Request) {
  try {
    // Five attempts per IP per minute: enough for a mistyped password, useless
    // for credential stuffing.
    enforceRateLimit(clientKey(request, "auth-session"), 5, 60_000);

    if (!tryGetServerEnv().ok) {
      return apiError(503, "not_configured", "This deployment has not been connected to Supabase yet.");
    }

    const input = bodySchema.parse(await readJson(request));

    const client = createServiceRoleClient();
    const { data, error } = await client.auth.signInWithPassword({
      email: input.email,
      password: input.password,
    });

    if (error || !data.session) {
      const message = /invalid login credentials/i.test(error?.message ?? "")
        ? "That email and password combination is not correct."
        : /email not confirmed/i.test(error?.message ?? "")
          ? "This email address has not been confirmed yet."
          : "Sign in failed. Please try again.";

      return apiError(401, "unauthenticated", message);
    }

    const { data: profile, error: profileError } = await client
      .from("profiles")
      .select("id, full_name, email, phone, role, status, must_change_password")
      .eq("id", data.user.id)
      .maybeSingle();

    // A failed read is a deployment problem, not an account problem. Saying "your
    // account was deactivated" here sent people to the owner over a missing schema.
    if (profileError) {
      console.error("[auth] profile read failed", { code: profileError.code, message: profileError.message });
      return apiError(
        503,
        "database_not_ready",
        "Signed in, but the application database could not be read. The migrations may not have been applied yet."
      );
    }

    if (!profile) {
      return apiError(403, "forbidden", "This account has no staff profile. Ask the owner to create one.");
    }

    if (profile.status !== "active") {
      return apiError(
        403,
        "account_inactive",
        profile.status === "suspended"
          ? "This account is suspended. Please speak to the owner."
          : "This account has been deactivated."
      );
    }

    await client.from("profiles").update({ last_login_at: new Date().toISOString() }).eq("id", profile.id);

    return apiSuccess({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_at: data.session.expires_at ?? null,
      token_type: "bearer",
      profile,
    });
  } catch (error) {
    if (error instanceof RateLimitError) {
      return apiError(429, "rate_limited", "Too many sign-in attempts. Wait a minute and try again.");
    }
    return handleApiError(error, "auth-session");
  }
}

/**
 * DELETE /api/v1/auth/session — revoke the caller's refresh token on sign out.
 * The Expo app also deletes the token from SecureStore; this is belt and braces.
 */
export async function DELETE(request: Request) {
  try {
    const authorization = request.headers.get("authorization") ?? "";
    const token = authorization.toLowerCase().startsWith("bearer ") ? authorization.slice(7) : null;

    if (!token) return apiSuccess({ revoked: false });

    const client = createServiceRoleClient();
    const { data } = await client.auth.getUser(token);
    if (data.user) {
      await client.auth.admin.signOut(token).catch(() => undefined);
    }

    return apiSuccess({ revoked: true });
  } catch (error) {
    return handleApiError(error, "auth-session-delete");
  }
}
