"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";

let browserClient: SupabaseClient | null = null;

/** Browser Supabase client (anon key only, RLS enforced). */
export function getBrowserSupabase(): SupabaseClient {
  if (!publicEnv.supabaseUrl || !publicEnv.supabaseAnonKey) {
    throw new Error(
      "Supabase is not configured. NEXT_PUBLIC_SUPABASE_URL must be the project URL "
        + "(https://<ref>.supabase.co, not the /rest/v1/ Data API address) and "
        + "NEXT_PUBLIC_SUPABASE_ANON_KEY must be set."
    );
  }
  if (!browserClient) {
    browserClient = createBrowserClient(publicEnv.supabaseUrl, publicEnv.supabaseAnonKey);
  }
  return browserClient;
}
