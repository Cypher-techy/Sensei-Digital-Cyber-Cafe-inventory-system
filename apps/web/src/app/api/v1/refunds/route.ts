/** POST /api/v1/refunds — manager and above. */
import { refundSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { clientKey, enforceRateLimit } from "@/lib/api/rate-limit";
import { rpc } from "@/lib/supabase/server";
import { dispatchNotifications } from "@/lib/notifications/dispatch";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager"]);
    enforceRateLimit(clientKey(request, "refund", userId), 10, 60_000);

    const input = refundSchema.parse(await readJson(request));

    const refund = await rpc(supabase, "process_refund", {
      p_sale_id: input.sale_id,
      p_amount: input.amount,
      p_method: input.method,
      p_reason: input.reason,
      p_items: input.items,
      p_restock: input.restock,
    });

    // Money left the till: alert the owner now rather than at the next cron tick.
    await dispatchNotifications("refund.processed");

    return apiSuccess({ refund });
  } catch (error) {
    return handleApiError(error, "refund-create");
  }
}
