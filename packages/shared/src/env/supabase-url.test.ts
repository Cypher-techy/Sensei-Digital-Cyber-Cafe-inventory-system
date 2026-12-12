import { describe, expect, it } from "vitest";
import {
  describeSupabaseUrlProblem,
  normalizeSupabaseUrl,
  supabaseUrlHint,
} from "./supabase-url";

/**
 * Regression cover for the deployment failure that produced
 * "Invalid path specified in request URL" (PGRST125): Supabase's dashboard shows the
 * Data API address (`…/rest/v1/`) more prominently than the project URL, and pasting
 * it made supabase-js request `…/rest/v1/rest/v1/…`.
 */
describe("normalizeSupabaseUrl", () => {
  it("keeps a plain project URL unchanged", () => {
    expect(normalizeSupabaseUrl("https://abcdefghijklm.supabase.co")).toBe(
      "https://abcdefghijklm.supabase.co"
    );
  });

  it("drops the Data API path that the dashboard displays", () => {
    expect(normalizeSupabaseUrl("https://ref.supabase.co/rest/v1/")).toBe("https://ref.supabase.co");
    expect(normalizeSupabaseUrl("https://ref.supabase.co/rest/v1")).toBe("https://ref.supabase.co");
    expect(normalizeSupabaseUrl("https://ref.supabase.co/auth/v1/")).toBe("https://ref.supabase.co");
  });

  it("drops a trailing slash", () => {
    expect(normalizeSupabaseUrl("https://ref.supabase.co/")).toBe("https://ref.supabase.co");
  });

  it("trims whitespace and wrapping quotes from a paste", () => {
    expect(normalizeSupabaseUrl("  https://ref.supabase.co \n")).toBe("https://ref.supabase.co");
    expect(normalizeSupabaseUrl('"https://ref.supabase.co"')).toBe("https://ref.supabase.co");
  });

  it("preserves a custom port (local Supabase CLI)", () => {
    expect(normalizeSupabaseUrl("http://127.0.0.1:54321/rest/v1/")).toBe("http://127.0.0.1:54321");
  });

  it("rejects values that are not absolute URLs", () => {
    expect(normalizeSupabaseUrl("ref.supabase.co")).toBeUndefined();
    expect(normalizeSupabaseUrl("not a url")).toBeUndefined();
    expect(normalizeSupabaseUrl("")).toBeUndefined();
    expect(normalizeSupabaseUrl(undefined)).toBeUndefined();
    expect(normalizeSupabaseUrl(null)).toBeUndefined();
  });

  it("rejects non-http schemes", () => {
    expect(normalizeSupabaseUrl("ftp://ref.supabase.co")).toBeUndefined();
    expect(normalizeSupabaseUrl("javascript:alert(1)")).toBeUndefined();
  });
});

describe("describeSupabaseUrlProblem", () => {
  it("reports nothing for a clean value or an absent one", () => {
    expect(describeSupabaseUrlProblem("https://ref.supabase.co")).toBeNull();
    expect(describeSupabaseUrlProblem("")).toBeNull();
    expect(describeSupabaseUrlProblem(undefined)).toBeNull();
  });

  it("flags the /rest/v1/ paste that broke the deployment", () => {
    expect(describeSupabaseUrlProblem("https://ref.supabase.co/rest/v1/")).toBe("has_path");
    expect(describeSupabaseUrlProblem("https://ref.supabase.co/auth/v1")).toBe("has_path");
  });

  it("does not nag about a harmless trailing slash", () => {
    // A trailing slash normalises to the same origin, so it is not a problem worth
    // reporting — only a real path is.
    expect(describeSupabaseUrlProblem("https://ref.supabase.co/")).toBeNull();
  });

  it("distinguishes a dashboard link from an API URL", () => {
    expect(describeSupabaseUrlProblem("https://supabase.com/dashboard/project/ref")).toBe("wrong_host");
  });

  it("flags unparseable values", () => {
    expect(describeSupabaseUrlProblem("ref.supabase.co")).toBe("not_a_url");
  });
});

describe("supabaseUrlHint", () => {
  it("tells the operator exactly what to paste, for every problem", () => {
    for (const problem of ["has_path", "wrong_host", "not_a_url"] as const) {
      const hint = supabaseUrlHint(problem);
      expect(hint).toContain("https://<ref>.supabase.co");
    }
  });
});
