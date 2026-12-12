/**
 * Session helpers for server components, route handlers and middleware.
 * The role always comes from the database, never from the JWT or the client.
 */
import { cache } from "react";
import type { User } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { ROLE_RANK, type AppRole, type Profile } from "@sensei/shared";

export interface SessionContext {
  user: User | null;
  profile: Profile | null;
  role: AppRole | null;
  isActive: boolean;
  isConfigured: boolean;
  /**
   * True when the profile read *failed* (as opposed to returning no row). The two look
   * identical to `maybeSingle()` but mean completely different things: a missing table
   * or a permission error is a deployment problem, not a staff member who was
   * deactivated. Treating them the same told people their account was disabled when the
   * database had never been set up.
   */
  profileUnavailable: boolean;
  /** PostgREST/Postgres code of the failed profile read, e.g. "PGRST205" or "42P01". */
  profileErrorCode: string | null;
}

/** Cached per request: resolves the authenticated user and their live profile. */
export const getSession = cache(async (): Promise<SessionContext> => {
  let client;
  try {
    client = await createServerSupabaseClient();
  } catch {
    return {
      user: null,
      profile: null,
      role: null,
      isActive: false,
      isConfigured: false,
      profileUnavailable: false,
      profileErrorCode: null,
    };
  }

  const {
    data: { user },
  } = await client.auth.getUser();

  if (!user) {
    return {
      user: null,
      profile: null,
      role: null,
      isActive: false,
      isConfigured: true,
      profileUnavailable: false,
      profileErrorCode: null,
    };
  }

  const { data: profile, error } = await client
    .from("profiles")
    .select("id, full_name, email, phone, role, status, avatar_url, must_change_password, last_seen_at, last_login_at, created_at, updated_at")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    // Never log the row, only the shape of the failure: table missing (PGRST205/42P01),
    // permission denied (42501), or something genuinely unexpected.
    console.error("[session] profile read failed", { code: error.code, message: error.message });
  }

  const typedProfile = (profile as Profile | null) ?? null;

  return {
    user,
    profile: typedProfile,
    role: typedProfile?.role ?? null,
    isActive: typedProfile?.status === "active",
    isConfigured: true,
    profileUnavailable: Boolean(error),
    profileErrorCode: error?.code ?? null,
  };
});

export function hasRole(role: AppRole | null, allowed: readonly AppRole[]): boolean {
  if (!role) return false;
  return allowed.includes(role);
}

export function hasMinRole(role: AppRole | null, minimum: AppRole): boolean {
  if (!role) return false;
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

/** Throws a typed error used by route handlers to produce 401/403 responses. */
export class AuthError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AuthError";
    this.status = status;
    this.code = code;
  }
}

export interface AuthenticatedContext {
  userId: string;
  profile: Profile;
  role: AppRole;
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
}

/** Route-handler guard: requires an authenticated, active account. */
export async function requireSession(roles?: readonly AppRole[]): Promise<AuthenticatedContext> {
  const session = await getSession();

  if (!session.user) {
    throw new AuthError(401, "unauthenticated", "You must sign in to continue.");
  }

  // 503, not 403: the credentials are fine, the database is not. A 403 here made a
  // missing schema look like a banned user to the Android app too.
  if (session.profileUnavailable) {
    throw new AuthError(
      503,
      "database_not_ready",
      "Signed in, but the application database could not be read. The migrations may not have been applied."
    );
  }

  if (!session.profile) {
    throw new AuthError(403, "no_profile", "This account has no staff profile. Ask the owner to create one.");
  }

  if (!session.isActive) {
    throw new AuthError(403, "account_inactive", "This account is not active. Contact the owner.");
  }

  if (roles && !roles.includes(session.profile.role)) {
    throw new AuthError(403, "forbidden", "Your role does not permit this action.");
  }

  return {
    userId: session.user.id,
    profile: session.profile,
    role: session.profile.role,
    supabase: await createServerSupabaseClient(),
  };
}

export async function requireMinRole(minimum: AppRole): Promise<AuthenticatedContext> {
  const context = await requireSession();
  if (!hasMinRole(context.role, minimum)) {
    throw new AuthError(403, "forbidden", "Your role does not permit this action.");
  }
  return context;
}
