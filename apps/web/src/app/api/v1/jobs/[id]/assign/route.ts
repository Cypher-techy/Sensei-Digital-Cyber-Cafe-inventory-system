/** POST /api/v1/jobs/[id]/assign — assign a job to staff. */
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({ assigned_to: z.string().uuid().nullable() });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const { id } = await context.params;
    const { assigned_to } = schema.parse(await readJson(request));

    const { data, error } = await supabase
      .from("service_jobs")
      .update({ assigned_to })
      .eq("id", id)
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return apiSuccess({ job: data });
  } catch (error) {
    return handleApiError(error, "job-assign");
  }
}
