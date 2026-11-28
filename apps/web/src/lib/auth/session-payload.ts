/**
 * Builds the session payload on the server for the initial render, so the shell
 * never has to wait for a client round-trip before it can draw the navigation.
 */
import { cache } from "react";
import { ROLE_LABELS, ROLE_RANK } from "@sensei/shared";
import { permissionsForRole } from "@/lib/auth/permissions";
import { getSession } from "@/lib/auth/session";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { SessionPayload } from "@/components/providers/session-provider";

export const apiSessionPayload = cache(async (): Promise<SessionPayload | null> => {
  const session = await getSession();
  if (!session.profile) return null;

  const supabase = await createServerSupabaseClient();

  const [settings, unread] = await Promise.all([
    supabase
      .from("business_settings")
      .select(
        "business_name, currency, currency_symbol, timezone, phone, email, address_line, city, receipt_footer, logo_url"
      )
      .maybeSingle(),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", session.profile.id)
      .eq("is_read", false)
      .eq("archived", false),
  ]);

  return {
    profile: {
      id: session.profile.id,
      full_name: session.profile.full_name,
      email: session.profile.email,
      phone: session.profile.phone,
      avatar_url: session.profile.avatar_url,
      role: session.profile.role,
      status: session.profile.status,
      must_change_password: session.profile.must_change_password,
      created_at: session.profile.created_at,
    },
    permissions: permissionsForRole(session.profile.role),
    role_label: ROLE_LABELS[session.profile.role],
    rank: ROLE_RANK[session.profile.role],
    business: settings.data
      ? {
          name: settings.data.business_name,
          currency: settings.data.currency,
          currency_symbol: settings.data.currency_symbol,
          timezone: settings.data.timezone,
          phone: settings.data.phone,
          email: settings.data.email,
          address: settings.data.address_line,
          city: settings.data.city,
          receipt_footer: settings.data.receipt_footer,
          logo_url: settings.data.logo_url,
        }
      : null,
    mpesa_configured: Boolean(process.env.MPESA_CONSUMER_KEY && process.env.MPESA_PASSKEY && process.env.MPESA_SHORTCODE),
    notification_counts: { unread: unread.count ?? 0 },
  };
});
