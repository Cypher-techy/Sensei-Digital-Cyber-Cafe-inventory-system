/** GET/PATCH /api/v1/customers/[id] */
import { customerSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const { id } = await context.params;

    const [customer, sales, jobs] = await Promise.all([
      supabase.from("customers").select("*").eq("id", id).maybeSingle(),
      supabase
        .from("sales")
        .select("id, sale_number, total, status, payment_status, created_at")
        .eq("customer_id", id)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        .from("service_jobs")
        .select("id, job_number, service_name, status, final_total, created_at")
        .eq("customer_id", id)
        .order("created_at", { ascending: false })
        .limit(20),
    ]);

    if (customer.error) throw new Error(customer.error.message);
    if (!customer.data) throw new Error("Customer not found");

    return apiSuccess({
      customer: customer.data,
      sales: sales.data ?? [],
      jobs: jobs.data ?? [],
    });
  } catch (error) {
    return handleApiError(error, "customer-get");
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const { id } = await context.params;
    const input = customerSchema.partial().parse(await readJson(request));

    const { data, error } = await supabase
      .from("customers")
      .update({ ...input, email: input.email ?? null })
      .eq("id", id)
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    return apiSuccess({ customer: data });
  } catch (error) {
    return handleApiError(error, "customer-update");
  }
}
