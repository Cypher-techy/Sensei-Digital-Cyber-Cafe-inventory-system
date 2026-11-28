/** POST /api/v1/notifications/unregister-device — called on sign-out. */
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({ token: z.string().min(10) });

export async function POST(request: Request) {
  try {
    const { supabase } = await requireSession();
    const { token } = schema.parse(await readJson(request));

    const deactivated = await rpc<boolean>(supabase, "deactivate_device_token", { p_token: token });

    return apiSuccess({ deactivated: Boolean(deactivated) });
  } catch (error) {
    return handleApiError(error, "unregister-device");
  }
}
