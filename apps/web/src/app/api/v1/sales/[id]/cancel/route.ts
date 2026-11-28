/** POST /api/v1/sales/[id]/cancel — manager and above. */
import { cancelSaleSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager"]);
    const { id } = await context.params;
    const { reason } = cancelSaleSchema.parse(await readJson(request));

    const sale = await rpc(supabase, "cancel_sale", { p_sale_id: id, p_reason: reason });

    return apiSuccess({ sale });
  } catch (error) {
    return handleApiError(error, "sale-cancel");
  }
}
