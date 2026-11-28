/** POST /api/v1/cash/close — close a cashier session with a counted amount. */
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({
  session_id: z.string().uuid(),
  counted_cash: z.coerce.number().min(0),
  notes: z.string().trim().max(500).optional(),
});

export async function POST(request: Request) {
  try {
    const { supabase } = await requireSession();
    const input = schema.parse(await readJson(request));

    const session = await rpc(supabase, "close_cash_session", {
      p_cash_session_id: input.session_id,
      p_counted_cash: input.counted_cash,
      p_notes: input.notes ?? null,
    });

    return apiSuccess({ session });
  } catch (error) {
    return handleApiError(error, "cash-close");
  }
}
