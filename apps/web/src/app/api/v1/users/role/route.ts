/** POST /api/v1/users/role — owner only, audited. */
import { changeRoleSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { supabase } = await requireSession(["owner"]);
    const input = changeRoleSchema.parse(await readJson(request));

    const profile = await rpc(supabase, "set_profile_role", {
      p_profile_id: input.profile_id,
      p_new_role: input.role,
      p_reason: input.reason,
    });

    return apiSuccess({ profile });
  } catch (error) {
    return handleApiError(error, "users-role");
  }
}
