/** POST /api/v1/jobs/[id]/status — move a job through its lifecycle. */
import { JOB_STATUS_FLOW, jobStatusSchema, type JobStatus } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { userId, supabase } = await requireSession();
    const { id } = await context.params;
    const input = jobStatusSchema.parse(await readJson(request));

    const { data: job, error } = await supabase
      .from("service_jobs")
      .select("id, status, assigned_to, received_by, created_by, service_name, job_number")
      .eq("id", id)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!job) throw new Error("Job not found");

    const from = job.status as JobStatus;
    if (from === input.status) {
      return apiSuccess({ job, unchanged: true });
    }

    const allowed = JOB_STATUS_FLOW[from] ?? [];
    if (!allowed.includes(input.status)) {
      throw new Error(`A job cannot move from ${from.replace("_", " ")} to ${input.status.replace("_", " ")}`);
    }

    const updates: Record<string, unknown> = { status: input.status };
    if (input.status === "completed") updates.completed_at = new Date().toISOString();
    if (input.status === "cancelled") updates.cancelled_at = new Date().toISOString();

    const { data: updated, error: updateError } = await supabase
      .from("service_jobs")
      .update(updates)
      .eq("id", id)
      .select("*")
      .single();

    if (updateError) throw new Error(updateError.message);

    await supabase.from("job_status_history").insert({
      service_job_id: id,
      from_status: from,
      to_status: input.status,
      changed_by: userId,
      notes: input.notes ?? null,
    });

    return apiSuccess({ job: updated });
  } catch (error) {
    return handleApiError(error, "job-status");
  }
}
