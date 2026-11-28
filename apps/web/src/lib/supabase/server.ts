/**
 * Server-side Supabase clients.
 *
 * - createServerSupabaseClient(): user-scoped, cookie based, RLS enforced.
 * - createServiceRoleClient(): bypasses RLS, server only, never serialise it.
 */
import { cookies, headers } from "next/headers";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/lib/env";

/**
 * Server client for the current request.
 *
 * Two credential sources are supported on purpose:
 *   * the session cookie (browser),
 *   * an `Authorization: Bearer` access token (Expo/Android app).
 * Both use the anon key, so RLS still governs every row.
 */
export async function createServerSupabaseClient(): Promise<SupabaseClient> {
  const env = getServerEnv();
  const cookieStore = await cookies();
  const requestHeaders = await headers();
  const authorization = requestHeaders.get("authorization");
  const bearer = authorization && authorization.toLowerCase().startsWith("bearer ") ? authorization.slice(7).trim() : null;

  if (bearer) {
    return createClient(env.supabaseUrl, env.supabaseAnonKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
      global: {
        headers: {
          Authorization: `Bearer ${bearer}`,
          "x-application-name": "sensei-mobile",
        },
      },
    });
  }

  return createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options?: CookieOptions }[]) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component render: middleware refreshes the
          // session instead, so this can be safely ignored.
        }
      },
    },
    global: {
      headers: {
        "x-application-name": "sensei-web",
      },
    },
  });
}

let serviceClient: SupabaseClient | null = null;

/**
 * Service-role client. Only for work that must cross RLS boundaries:
 * M-Pesa callbacks, notification delivery, auth user administration and
 * scheduled maintenance. Never import this into a client component.
 */
export function createServiceRoleClient(): SupabaseClient {
  const env = getServerEnv();

  if (!env.supabaseServiceRoleKey) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is not configured. This operation requires server-side administration."
    );
  }

  if (!serviceClient) {
    serviceClient = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
      global: {
        headers: { "x-application-name": "sensei-web-service" },
      },
    });
  }

  return serviceClient;
}

/** RPC helper that unwraps PostgREST errors into thrown Errors. */
export async function rpc<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  const { data, error } = await client.rpc(fn, args);
  if (error) {
    const wrapped = new Error(error.message);
    (wrapped as Error & { code?: string; details?: string; hint?: string }).code = error.code;
    (wrapped as Error & { details?: string }).details = error.details ?? undefined;
    (wrapped as Error & { hint?: string }).hint = error.hint ?? undefined;
    throw wrapped;
  }
  return data as T;
}
