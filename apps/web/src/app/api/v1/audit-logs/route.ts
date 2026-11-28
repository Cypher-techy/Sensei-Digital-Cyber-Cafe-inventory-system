/** GET /api/v1/audit-logs — owner and admin only. */
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, paginated, parsePagination } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin"]);
    const url = new URL(request.url);
    const pagination = parsePagination(url.searchParams);

    const action = url.searchParams.get("action");
    const entity = url.searchParams.get("entity_type");
    const actor = url.searchParams.get("actor_id");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");

    let builder = supabase
      .from("audit_logs")
      .select("id, actor_id, actor_role, actor_email, action, entity_type, entity_id, description, metadata, created_at", { count: "exact" })
      .order("created_at", { ascending: false });

    if (action) builder = builder.ilike("action", `%${action}%`);
    if (entity) builder = builder.eq("entity_type", entity);
    if (actor) builder = builder.eq("actor_id", actor);
    if (from) builder = builder.gte("created_at", `${from}T00:00:00+03:00`);
    if (to) builder = builder.lte("created_at", `${to}T23:59:59+03:00`);

    const { data, error, count } = await builder.range(pagination.from, pagination.to);
    if (error) throw new Error(error.message);

    return apiSuccess(paginated(data ?? [], pagination.page, pagination.pageSize, count ?? 0));
  } catch (error) {
    return handleApiError(error, "audit-logs");
  }
}
