import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A signed-in person with no readable profile is not a deactivated person.
 *
 * The app used to treat "no profile row" and "the profile read failed" identically and
 * render "This account is deactivated", which sends someone to the owner over a missing
 * schema or a trigger that never fired. These tests pin the three cases apart.
 */

const getUser = vi.fn();
const maybeSingle = vi.fn();
const select = vi.fn(() => ({ eq: () => ({ maybeSingle }) }));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser },
    from: () => ({ select }),
  }),
}));

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "owner@example.com" };

async function session() {
  vi.resetModules();
  const { getSession } = await import("@/lib/auth/session");
  return getSession();
}

describe("getSession: profile states", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://ref.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    getUser.mockReset();
    maybeSingle.mockReset();
    getUser.mockResolvedValue({ data: { user: USER } });
  });

  it("reports a real deactivation as inactive", async () => {
    maybeSingle.mockResolvedValue({
      data: { id: USER.id, email: USER.email, role: "employee", status: "deactivated" },
      error: null,
    });

    const result = await session();
    expect(result.profile?.status).toBe("deactivated");
    expect(result.isActive).toBe(false);
    expect(result.profileUnavailable).toBe(false);
  });

  it("distinguishes a failed read from a deactivation", async () => {
    // What the Supabase client returns when the table does not exist.
    maybeSingle.mockResolvedValue({ data: null, error: { code: "PGRST205", message: "Could not find the table public.profiles" } });

    const result = await session();
    expect(result.profile).toBeNull();
    expect(result.profileUnavailable).toBe(true);
    expect(result.profileErrorCode).toBe("PGRST205");
  });

  it("distinguishes a missing row from a deactivation", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    const result = await session();
    expect(result.profile).toBeNull();
    expect(result.profileUnavailable).toBe(false);
    expect(result.profileErrorCode).toBeNull();
  });

  it("treats an active profile as active", async () => {
    maybeSingle.mockResolvedValue({
      data: { id: USER.id, email: USER.email, role: "owner", status: "active" },
      error: null,
    });

    const result = await session();
    expect(result.isActive).toBe(true);
    expect(result.role).toBe("owner");
  });
});

describe("requireSession: error codes", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://ref.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    getUser.mockReset();
    maybeSingle.mockReset();
    getUser.mockResolvedValue({ data: { user: USER } });
  });

  it("answers 503 when the database is not ready", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { code: "42P01", message: "relation does not exist" } });

    const { requireSession } = await import("@/lib/auth/session");
    await expect(requireSession()).rejects.toMatchObject({ status: 503, code: "database_not_ready" });
  });

  it("answers 403 with no_profile for a missing row", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    const { requireSession } = await import("@/lib/auth/session");
    await expect(requireSession()).rejects.toMatchObject({ status: 403, code: "no_profile" });
  });

  it("answers 401 when signed out", async () => {
    getUser.mockResolvedValue({ data: { user: null } });

    const { requireSession } = await import("@/lib/auth/session");
    await expect(requireSession()).rejects.toMatchObject({ status: 401, code: "unauthenticated" });
  });
});
