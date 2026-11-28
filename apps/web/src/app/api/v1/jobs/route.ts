/**
 * GET  /api/v1/jobs — cyber service job queue
 * POST /api/v1/jobs — create a job
 *
 * Employees only see jobs assigned to them (enforced by RLS), so this route never
 * needs to filter by user manually.
 */
import { jobQuerySchema, jobSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, apiSuccess, handleApiError, paginated, parsePagination, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Jobs that still need someone to do something. */
const OPEN_JOB_STATUSES = ["received", "in_progress", "waiting"];

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession();
    const url = new URL(request.url);
    const query = jobQuerySchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      assigned_to: url.searchParams.get("assigned_to") ?? undefined,
      search: url.searchParams.get("search") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      page_size: url.searchParams.get("page_size") ?? undefined,
    });
    const pagination = parsePagination(new URLSearchParams({ page: String(query.page), page_size: String(query.page_size) }));

    let builder = supabase
      .from("service_jobs")
      .select(
        "id, job_number, customer_name, customer_phone, service_name, description, status, payment_status, quantity, pages, copies, paper_size, colour_mode, duplex, quoted_total, final_total, amount_paid, assigned_to, received_at, expected_at, completed_at, priority, created_at, assigned_profile:profiles!service_jobs_assigned_to_fkey(id, full_name)",
        { count: "exact" }
      )
      .order("created_at", { ascending: false });

    if (query.status === "active") {
      builder = builder.in("status", OPEN_JOB_STATUSES);
    } else if (query.status !== "all") {
      builder = builder.eq("status", query.status);
    }
    if (query.assigned_to) builder = builder.eq("assigned_to", query.assigned_to);
    if (query.search) {
      const term = query.search.replace(/[%_,]/g, "");
      builder = builder.or(`job_number.ilike.%${term}%,customer_name.ilike.%${term}%,service_name.ilike.%${term}%`);
    }

    const { data, error, count } = await builder.range(pagination.from, pagination.to);
    if (error) throw new Error(error.message);

    return apiSuccess(paginated(data ?? [], query.page, query.page_size, count ?? 0));
  } catch (error) {
    return handleApiError(error, "jobs-list");
  }
}

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const input = jobSchema.parse(await readJson(request));

    const { data: service, error: serviceError } = await supabase
      .from("services")
      .select("id, name, unit_price, minimum_charge, supports_print_options, color_price, bw_price")
      .eq("id", input.service_id)
      .maybeSingle();

    if (serviceError) throw new Error(serviceError.message);
    if (!service) throw new Error("Service not found");

    // Pricing is resolved server-side; the client's figure is only a hint.
    let unitPrice = Number(input.unit_price ?? service.unit_price ?? 0);
    if (service.supports_print_options && input.pages) {
      if (input.colour_mode === "colour" && service.color_price) unitPrice = Number(service.color_price);
      else if (input.colour_mode === "black_white" && service.bw_price) unitPrice = Number(service.bw_price);
    }

    const quantity = input.pages ? input.pages * input.copies : input.quantity;
    const computed = Math.max(quantity * unitPrice, Number(service.minimum_charge ?? 0));
    const quoted = input.quoted_total > 0 ? input.quoted_total : Math.round(computed * 100) / 100;

    const jobNumber = `JOB-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(Math.random() * 9000 + 1000)}`;

    const { data, error } = await supabase
      .from("service_jobs")
      .insert({
        job_number: jobNumber,
        customer_id: input.customer_id,
        customer_name: input.customer_name ?? null,
        customer_phone: input.customer_phone ?? null,
        service_id: input.service_id,
        service_name: service.name,
        description: input.description,
        status: "received",
        quantity,
        unit_price: unitPrice,
        pages: input.pages ?? null,
        copies: input.copies,
        paper_size: input.paper_size,
        colour_mode: input.colour_mode ?? null,
        duplex: input.duplex,
        quoted_total: quoted,
        assigned_to: input.assigned_to ?? null,
        expected_at: input.expected_at ?? null,
        priority: input.priority,
        notes: input.notes ?? null,
        received_by: userId,
        created_by: userId,
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    await supabase.from("job_status_history").insert({
      service_job_id: data.id,
      from_status: null,
      to_status: "received",
      changed_by: userId,
      assigned_to: input.assigned_to ?? null,
      notes: "Job created",
    });

    return apiCreated({ job: data });
  } catch (error) {
    return handleApiError(error, "job-create");
  }
}
