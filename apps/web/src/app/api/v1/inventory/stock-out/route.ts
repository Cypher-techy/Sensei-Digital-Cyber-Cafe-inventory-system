import { stockOutSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const input = stockOutSchema.parse(await readJson(request));

    const movement = await rpc(supabase, "stock_out", {
      p_product_id: input.product_id,
      p_quantity: input.quantity,
      p_movement_type: input.movement_type,
      p_reason: input.reason,
      p_notes: input.notes ?? null,
      p_idempotency_key: input.idempotency_key ?? null,
    });

    return apiSuccess({ movement });
  } catch (error) {
    return handleApiError(error, "stock-out");
  }
}
