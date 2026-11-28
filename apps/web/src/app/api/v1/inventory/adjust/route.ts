import { stockAdjustSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager"]);
    const input = stockAdjustSchema.parse(await readJson(request));

    const movement = await rpc(supabase, "adjust_stock_to", {
      p_product_id: input.product_id,
      p_counted_quantity: input.counted_quantity,
      p_reason: input.reason,
    });

    return apiSuccess({ movement });
  } catch (error) {
    return handleApiError(error, "stock-adjust");
  }
}
