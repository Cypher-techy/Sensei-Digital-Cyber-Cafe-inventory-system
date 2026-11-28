/** GET /api/v1/cash — cash sessions with reconciliation figures. */
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const url = new URL(request.url);

    const sessions = await rpc(supabase, "report_cash_reconciliation", {
      p_from: url.searchParams.get("from") ?? null,
      p_to: url.searchParams.get("to") ?? null,
    });

    return apiSuccess({ sessions });
  } catch (error) {
    return handleApiError(error, "cash-sessions");
  }
}
