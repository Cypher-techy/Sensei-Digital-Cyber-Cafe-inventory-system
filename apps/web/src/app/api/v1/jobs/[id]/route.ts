import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requireSession();
    const { id } = await context.params;

    const [job, history, items] = await Promise.all([
      supabase
        .from("service_jobs")
        .select("*, service:services(id, name, pricing_method), assigned_profile:profiles!service_jobs_assigned_to_fkey(id, full_name)")
        .eq("id", id)
        .maybeSingle(),
      supabase
        .from("job_status_history")
        .select("id, from_status, to_status, notes, created_at, changed_by")
        .eq("service_job_id", id)
        .order("created_at", { ascending: false }),
      supabase.from("service_job_items").select("*").eq("service_job_id", id),
    ]);

    if (job.error) throw new Error(job.error.message);
    if (!job.data) throw new Error("Job not found");

    return apiSuccess({ job: job.data, history: history.data ?? [], items: items.data ?? [] });
  } catch (error) {
    return handleApiError(error, "job-get");
  }
}
