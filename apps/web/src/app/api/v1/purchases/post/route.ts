/** POST /api/v1/purchases/post — post an existing draft goods receipt. */
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({ goods_receipt_id: z.string().uuid() });

export async function POST(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager"]);
    const { goods_receipt_id } = schema.parse(await readJson(request));

    const receipt = await rpc(supabase, "post_goods_receipt", { p_goods_receipt_id: goods_receipt_id });

    return apiSuccess({ goods_receipt: receipt });
  } catch (error) {
    return handleApiError(error, "purchase-post");
  }
}
