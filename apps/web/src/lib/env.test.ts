import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Guards the web app's env layer against the paste that broke a real deployment:
 * `NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co/rest/v1/` made supabase-js call
 * `/rest/v1/rest/v1/…` and every request failed with PGRST125
 * "Invalid path specified in request URL".
 *
 * These assertions are on the values the clients actually receive, not on the helper.
 */

const BASE = {
  NEXT_PUBLIC_SUPABASE_URL: "https://ref.supabase.co/rest/v1/",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "  eyJhbGciOiJIUzI1NiJ9.anon.signature  ",
  SUPABASE_SERVICE_ROLE_KEY: "service-role\n",
};

async function loadEnv() {
  vi.resetModules();
  return import("@/lib/env");
}

describe("env: supabase URL survives a Data API paste", () => {
  beforeEach(() => {
    for (const [key, value] of Object.entries(BASE)) vi.stubEnv(key, value);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("gives clients the origin, never the pasted path", async () => {
    const { publicEnv, getServerEnv } = await loadEnv();

    expect(publicEnv.supabaseUrl).toBe("https://ref.supabase.co");
    expect(getServerEnv().supabaseUrl).toBe("https://ref.supabase.co");

    // The failure that was reported: the API path doubled up.
    const wouldRequest = `${getServerEnv().supabaseUrl}/rest/v1/sales`;
    expect(wouldRequest).toBe("https://ref.supabase.co/rest/v1/sales");
    expect(wouldRequest).not.toContain("/rest/v1/rest/v1");
  });

  it("strips whitespace from pasted keys", async () => {
    const { getServerEnv } = await loadEnv();
    expect(getServerEnv().supabaseAnonKey).toBe("eyJhbGciOiJIUzI1NiJ9.anon.signature");
    expect(getServerEnv().supabaseServiceRoleKey).toBe("service-role");
  });

  it("reports the path on the readiness screen without exposing the value", async () => {
    const { getReadinessReport } = await loadEnv();
    const report = getReadinessReport();

    expect(report.supabaseUrlProblem?.problem).toBe("has_path");
    expect(report.supabaseUrlProblem?.hint).toContain("https://<ref>.supabase.co");
    // A path is corrected silently, so it must not block a working deployment.
    expect(report.ready).toBe(true);
    expect(JSON.stringify(report)).not.toContain("ref.supabase.co");
  });

  it("treats a dashboard link as blocking, not as an API base", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.com/dashboard/project/ref");
    const { getReadinessReport, getServerEnv } = await loadEnv();

    expect(getReadinessReport().ready).toBe(false);
    expect(getReadinessReport().supabaseUrlProblem?.problem).toBe("wrong_host");
    expect(() => getServerEnv()).toThrow(/not usable/i);
  });

  it("still boots with a clean value", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://ref.supabase.co");
    const { getReadinessReport, publicEnv } = await loadEnv();

    expect(publicEnv.supabaseUrl).toBe("https://ref.supabase.co");
    expect(getReadinessReport().supabaseUrlProblem).toBeNull();
    expect(getReadinessReport().ready).toBe(true);
  });
});
