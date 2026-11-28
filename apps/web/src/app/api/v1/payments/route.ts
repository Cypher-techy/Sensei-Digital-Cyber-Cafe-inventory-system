/** GET /api/v1/payments — payment ledger with method/status filters. */
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, paginated, parsePagination } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager"]);
    const url = new URL(request.url);
    const pagination = parsePagination(url.searchParams);

    const method = url.searchParams.get("method");
    const status = url.searchParams.get("status");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");

    let builder = supabase
      .from("payments")
      .select(
        "id, payment_number, method, status, amount, currency, provider_reference, reference, payer_phone, confirmed_at, failure_reason, created_at, sale:sales(id, sale_number, total, status)",
        { count: "exact" }
      )
      .order("created_at", { ascending: false });

    if (method && method !== "all") builder = builder.eq("method", method);
    if (status && status !== "all") builder = builder.eq("status", status);
    if (from) builder = builder.gte("created_at", `${from}T00:00:00+03:00`);
    if (to) builder = builder.lte("created_at", `${to}T23:59:59+03:00`);

    const { data, error, count } = await builder.range(pagination.from, pagination.to);
    if (error) throw new Error(error.message);

    return apiSuccess(paginated(data ?? [], pagination.page, pagination.pageSize, count ?? 0));
  } catch (error) {
    return handleApiError(error, "payments-list");
  }
}
