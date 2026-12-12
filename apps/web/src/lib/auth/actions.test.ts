import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The registration form is the first thing a new deployment shows, so a broken
 * environment must produce an explanation there rather than a raw provider string.
 *
 * These tests call the real server action with a stubbed Supabase client that fails the
 * way production did: PGRST125 "Invalid path specified in request URL", raised when
 * NEXT_PUBLIC_SUPABASE_URL carries a `/rest/v1/` path.
 */

const signUp = vi.fn();
const signInWithPassword = vi.fn();
const resetPasswordForEmail = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: { signUp, signInWithPassword, resetPasswordForEmail },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

function formData(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const VALID = {
  full_name: "Jane Wanjiku",
  email: "jane@example.com",
  password: "Password123",
  confirm_password: "Password123",
};

describe("signUpAction on a misconfigured deployment", () => {
  beforeEach(() => {
    for (const [key, value] of Object.entries({
      NEXT_PUBLIC_SUPABASE_URL: "https://ref.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
    })) {
      vi.stubEnv(key, value);
    }
    signUp.mockReset();
    signInWithPassword.mockReset();
  });

  it("explains PGRST125 instead of echoing it", async () => {
    signUp.mockResolvedValue({
      data: {},
      error: { message: "Invalid path specified in request URL", code: "PGRST125" },
    });

    const { signUpAction } = await import("@/lib/auth/actions");
    const state = await signUpAction({ ok: false }, formData(VALID));

    expect(state.ok).toBe(false);
    expect(state.message).toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect((state.message ?? "").toLowerCase()).toContain("nobody can create an account");
    expect(state.message).not.toMatch(/^Invalid path specified/);
  });

  it("survives a thrown transport error", async () => {
    signUp.mockRejectedValue(new TypeError("Failed to fetch"));

    const { signUpAction } = await import("@/lib/auth/actions");
    const state = await signUpAction({ ok: false }, formData(VALID));

    expect(state.ok).toBe(false);
    expect(state.message).toContain("could not reach Supabase");
    // A thrown error must never escape as an unhandled exception.
    expect(state.message).not.toContain("TypeError");
  });

  it("keeps a duplicate-account message friendly", async () => {
    signUp.mockResolvedValue({ data: {}, error: { message: "User already registered", status: 422 } });

    const { signUpAction } = await import("@/lib/auth/actions");
    const state = await signUpAction({ ok: false }, formData(VALID));

    expect(state.message).toContain("already exists");
  });

  it("still reports validation problems as field errors", async () => {
    const { signUpAction } = await import("@/lib/auth/actions");
    const state = await signUpAction({ ok: false }, formData({ ...VALID, confirm_password: "different" }));

    expect(state.ok).toBe(false);
    expect(state.fieldErrors?.confirm_password?.[0]).toBeTruthy();
    expect(signUp).not.toHaveBeenCalled();
  });
});

describe("signInAction on a misconfigured deployment", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://ref.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    signInWithPassword.mockReset();
  });

  it("does not call a broken deployment a wrong password", async () => {
    signInWithPassword.mockResolvedValue({
      data: {},
      error: { message: "Invalid path specified in request URL", code: "PGRST125" },
    });

    const { signInAction } = await import("@/lib/auth/actions");
    const state = await signInAction({ ok: false }, formData({ email: "jane@example.com", password: "Password123" }));

    expect(state.message).toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect(state.message).not.toMatch(/email and password combination/i);
  });

  it("still says the password is wrong when it is", async () => {
    signInWithPassword.mockResolvedValue({ data: {}, error: { message: "Invalid login credentials" } });

    const { signInAction } = await import("@/lib/auth/actions");
    const state = await signInAction({ ok: false }, formData({ email: "jane@example.com", password: "Password123" }));

    expect(state.message).toMatch(/email and password combination/i);
  });
});
