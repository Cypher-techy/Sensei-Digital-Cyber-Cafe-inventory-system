/** POST /api/v1/users/status — suspend or reactivate an account (audited). */
import { changeStatusSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin"]);
    const input = changeStatusSchema.parse(await readJson(request));

    const profile = await rpc(supabase, "set_profile_status", {
      p_profile_id: input.profile_id,
      p_new_status: input.status,
      p_reason: input.reason,
    });

    return apiSuccess({ profile });
  } catch (error) {
    return handleApiError(error, "users-status");
  }
}
