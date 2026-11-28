/**
 * GET   /api/v1/me — the signed-in profile, permissions and business context.
 * PATCH /api/v1/me — update your own name and phone number.
 *
 * Role and status are never writable here (the database triggers block it).
 */
import { ROLE_LABELS, ROLE_RANK, updateProfileSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { permissionsForRole } from "@/lib/auth/permissions";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { profile, role, supabase } = await requireSession();

    const [settings, unread] = await Promise.all([
      supabase
        .from("business_settings")
        .select(
          "business_name, currency, currency_symbol, timezone, phone, email, address_line, city, receipt_footer, logo_url, tax_enabled, mpesa_enabled"
        )
        .maybeSingle(),
      supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", profile.id)
        .eq("is_read", false)
        .eq("archived", false),
    ]);

    const business = settings.data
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
      : null;

    return apiSuccess({
      profile,
      role,
      role_label: ROLE_LABELS[role],
      rank: ROLE_RANK[role],
      permissions: permissionsForRole(role),
      business,
      mpesa_configured: Boolean(process.env.MPESA_CONSUMER_KEY && process.env.MPESA_PASSKEY),
      notification_counts: { unread: unread.count ?? 0 },
    });
  } catch (error) {
    return handleApiError(error, "me-get");
  }
}

export async function PATCH(request: Request) {
  try {
    const { userId, supabase } = await requireSession();
    const input = updateProfileSchema.parse(await readJson(request));

    const { data, error } = await supabase
      .from("profiles")
      .update({ full_name: input.full_name, phone: input.phone ?? null })
      .eq("id", userId)
      .select("id, full_name, email, phone, role, status, avatar_url, must_change_password")
      .single();

    if (error) throw new Error(error.message);

    return apiSuccess({ profile: data });
  } catch (error) {
    return handleApiError(error, "me-update");
  }
}
