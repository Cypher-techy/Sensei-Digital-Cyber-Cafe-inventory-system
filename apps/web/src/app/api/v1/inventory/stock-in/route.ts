/**
 * POST /api/v1/inventory/stock-in
 * Stock only ever moves through the ledger functions; this route cannot write
 * products.stock_quantity directly (the database blocks that).
 */
import { stockInSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const input = stockInSchema.parse(await readJson(request));

    const movement = await rpc(supabase, "stock_in", {
      p_product_id: input.product_id,
      p_quantity: input.quantity,
      p_unit_cost: input.unit_cost ?? null,
      p_reason: input.reason ?? null,
      p_notes: input.notes ?? null,
      p_idempotency_key: input.idempotency_key ?? null,
    });

    return apiSuccess({ movement });
  } catch (error) {
    return handleApiError(error, "stock-in");
  }
}
