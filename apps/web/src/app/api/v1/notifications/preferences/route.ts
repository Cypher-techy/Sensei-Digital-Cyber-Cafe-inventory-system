/** GET/PATCH /api/v1/notifications/preferences */
import { notificationPreferenceSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { userId, supabase } = await requireSession();
    const { data, error } = await supabase
      .from("notification_preferences")
      .select("*")
      .eq("profile_id", userId)
      .order("category");
    if (error) throw new Error(error.message);
    return apiSuccess({ preferences: data ?? [] });
  } catch (error) {
    return handleApiError(error, "notification-preferences");
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase } = await requireSession();
    const input = notificationPreferenceSchema.parse(await readJson(request));

    const preference = await rpc(supabase, "update_notification_preference", {
      p_category: input.category,
      p_in_app: input.in_app_enabled ?? null,
      p_push: input.push_enabled ?? null,
      p_sound: input.sound_enabled ?? null,
      p_vibration: input.vibration_enabled ?? null,
      p_quiet_hours_enabled: input.quiet_hours_enabled ?? null,
      p_quiet_hours_start: input.quiet_hours_start ?? null,
      p_quiet_hours_end: input.quiet_hours_end ?? null,
      p_minimum_severity: input.minimum_severity ?? null,
    });

    return apiSuccess({ preference });
  } catch (error) {
    return handleApiError(error, "notification-preference-update");
  }
}
