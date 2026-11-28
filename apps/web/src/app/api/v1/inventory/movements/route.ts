import { stockMovementQuerySchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession();
    const url = new URL(request.url);

    const query = stockMovementQuerySchema.parse({
      product_id: url.searchParams.get("product_id") ?? undefined,
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });

    const movements = await rpc(supabase, "report_stock_movements", {
      p_product_id: query.product_id,
      p_from: query.from ?? null,
      p_to: query.to ?? null,
      p_limit: query.limit,
    });

    return apiSuccess({ movements });
  } catch (error) {
    return handleApiError(error, "stock-movements");
  }
}
