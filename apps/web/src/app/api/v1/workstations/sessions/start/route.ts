/** POST /api/v1/workstations/sessions/start — start a billable internet session. */
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({
  workstation_id: z.string().uuid(),
  customer_id: z.string().uuid().nullable().optional(),
  customer_name: z.string().trim().max(120).optional(),
  planned_minutes: z.coerce.number().int().min(0).max(600).optional(),
});

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const input = schema.parse(await readJson(request));

    const { data: workstation, error: workstationError } = await supabase
      .from("workstations")
      .select("id, hourly_rate, status")
      .eq("id", input.workstation_id)
      .maybeSingle();

    if (workstationError) throw new Error(workstationError.message);
    if (!workstation) throw new Error("Workstation not found");
    if (workstation.status === "maintenance" || workstation.status === "offline") {
      throw new Error(`This workstation is ${workstation.status} and cannot be used`);
    }

    const { data: existing } = await supabase
      .from("workstation_sessions")
      .select("id")
      .eq("workstation_id", input.workstation_id)
      .eq("status", "active")
      .maybeSingle();

    if (existing) throw new Error("This workstation already has an active session");

    const { data, error } = await supabase
      .from("workstation_sessions")
      .insert({
        workstation_id: input.workstation_id,
        customer_id: input.customer_id ?? null,
        customer_name: input.customer_name ?? null,
        planned_minutes: input.planned_minutes ?? null,
        rate_per_hour: workstation.hourly_rate,
        status: "active",
        started_by: userId,
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    await supabase.from("workstations").update({ status: "in_use" }).eq("id", input.workstation_id);

    return apiCreated({ session: data });
  } catch (error) {
    return handleApiError(error, "workstation-start");
  }
}
