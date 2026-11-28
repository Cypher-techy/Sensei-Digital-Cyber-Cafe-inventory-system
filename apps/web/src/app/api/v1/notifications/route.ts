/**
 * GET /api/v1/notifications — the signed-in user's inbox.
 * RLS guarantees a user can only ever read their own notifications.
 */
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, parsePagination } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { userId, supabase } = await requireSession();
    const url = new URL(request.url);
    const pagination = parsePagination(url.searchParams);
    const unreadOnly = url.searchParams.get("unread_only") === "true";

    let builder = supabase
      .from("notifications")
      .select("id, event_id, category, severity, title, body, data, reference_type, reference_id, is_read, read_at, created_at", { count: "exact" })
      .eq("recipient_id", userId)
      .eq("archived", false)
      .order("created_at", { ascending: false });

    if (unreadOnly) builder = builder.eq("is_read", false);

    const [{ data, error, count }, unread] = await Promise.all([
      builder.range(pagination.from, pagination.to),
      supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", userId)
        .eq("is_read", false),
    ]);

    if (error) throw new Error(error.message);

    return apiSuccess({
      data: data ?? [],
      pagination: {
        page: pagination.page,
        page_size: pagination.pageSize,
        total: count ?? 0,
        total_pages: Math.max(1, Math.ceil((count ?? 0) / pagination.pageSize)),
      },
      unread_count: unread.count ?? 0,
    });
  } catch (error) {
    return handleApiError(error, "notifications-list");
  }
}
