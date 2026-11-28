/**
 * POST /api/v1/notifications/register-device
 * Registers (or refreshes) an Expo push token for the signed-in user.
 */
import { registerDeviceSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { supabase } = await requireSession();
    const input = registerDeviceSchema.parse(await readJson(request));

    const device = await rpc(supabase, "register_device_token", {
      p_token: input.token,
      p_platform: input.platform,
      p_device_name: input.device_name ?? null,
      p_app_version: input.app_version ?? null,
    });

    return apiCreated({ device });
  } catch (error) {
    return handleApiError(error, "register-device");
  }
}
