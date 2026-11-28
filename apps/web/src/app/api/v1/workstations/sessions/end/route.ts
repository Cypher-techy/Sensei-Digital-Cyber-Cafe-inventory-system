/**
 * POST /api/v1/workstations/sessions/end
 *
 * Ends a session and computes the billable amount from elapsed minutes.
 * The amount is only a proposal: the cashier adds it to a POS sale, which
 * re-prices everything server-side.
 */
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({ session_id: z.string().uuid() });

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const { session_id } = schema.parse(await readJson(request));

    const { data: session, error } = await supabase
      .from("workstation_sessions")
      .select("id, workstation_id, started_at, rate_per_hour, status")
      .eq("id", session_id)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!session) throw new Error("Session not found");
    if (session.status !== "active") throw new Error("This session has already ended");

    const { data: workstation } = await supabase
      .from("workstations")
      .select("minimum_minutes")
      .eq("id", session.workstation_id)
      .maybeSingle();

    const endedAt = new Date();
    const minutesUsed = Math.max(
      0,
      Math.round(((endedAt.getTime() - new Date(session.started_at as string).getTime()) / 60000) * 100) / 100
    );
    const billableMinutes = Math.max(minutesUsed, Number(workstation?.minimum_minutes ?? 0));
    const amount = Math.round((billableMinutes / 60) * Number(session.rate_per_hour) * 100) / 100;

    const { data: updated, error: updateError } = await supabase
      .from("workstation_sessions")
      .update({
        ended_at: endedAt.toISOString(),
        minutes_used: minutesUsed,
        billable_minutes: billableMinutes,
        amount,
        status: "completed",
        ended_by: userId,
      })
      .eq("id", session_id)
      .select("*")
      .single();

    if (updateError) throw new Error(updateError.message);

    await supabase.from("workstations").update({ status: "available" }).eq("id", session.workstation_id);

    return apiSuccess({ session: updated });
  } catch (error) {
    return handleApiError(error, "workstation-end");
  }
}
