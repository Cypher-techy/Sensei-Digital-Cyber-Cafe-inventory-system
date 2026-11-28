/** GET /api/v1/workstations — workstations with their live session. */
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { supabase } = await requireSession();
    const [workstations, sessions] = await Promise.all([
      supabase
        .from("workstations")
        .select("id, code, name, description, status, hourly_rate, per_minute_rate, minimum_minutes, location, is_active")
        .eq("is_active", true)
        .order("code"),
      supabase
        .from("workstation_sessions")
        .select("id, workstation_id, customer_name, started_at, planned_minutes, rate_per_hour, status, customer:customers(id, full_name)")
        .eq("status", "active"),
    ]);

    if (workstations.error) throw new Error(workstations.error.message);

    const activeByWorkstation = new Map<string, unknown>();
    for (const session of sessions.data ?? []) {
      activeByWorkstation.set(session.workstation_id as string, session);
    }

    const rows = (workstations.data ?? []).map((workstation) => ({
      ...workstation,
      active_session: activeByWorkstation.get(workstation.id) ?? null,
    }));

    return apiSuccess({ workstations: rows });
  } catch (error) {
    return handleApiError(error, "workstations-list");
  }
}
