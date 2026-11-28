/** POST /api/v1/notifications/read — mark one, several or all as read. */
import { markReadSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { supabase } = await requireSession();
    const input = markReadSchema.parse(await readJson(request));

    const updated = await rpc<number>(supabase, "mark_notifications_read", {
      p_notification_ids: input.notification_ids ?? null,
      p_mark_all: input.mark_all,
    });

    return apiSuccess({ updated: updated ?? 0 });
  } catch (error) {
    return handleApiError(error, "notifications-read");
  }
}
