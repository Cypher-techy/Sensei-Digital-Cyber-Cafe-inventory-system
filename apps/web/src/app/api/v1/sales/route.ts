/**
 * GET /api/v1/sales — sales history with filters and pagination.
 * Cashiers see the counter history; employees see only their own sales (RLS).
 */
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, paginated, parsePagination } from "@/lib/api/responses";
import { sweepExpiredSales } from "@/lib/maintenance";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const querySchema = z.object({
  status: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  customer_id: z.string().uuid().optional(),
  search: z.string().max(80).optional(),
});

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager", "cashier", "employee"]);

    // Anyone opening the sales list is a good moment to free stock held by expired
    // M-Pesa prompts. No-ops within its interval and never throws.
    await sweepExpiredSales("sales-list");

    const url = new URL(request.url);
    const query = querySchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
      customer_id: url.searchParams.get("customer_id") ?? undefined,
      search: url.searchParams.get("search") ?? undefined,
    });
    const pagination = parsePagination(url.searchParams);

    let builder = supabase
      .from("sales")
      .select(
        "id, sale_number, status, payment_status, subtotal, discount_total, total, amount_paid, amount_due, change_given, item_count, created_at, completed_at, hold_label, customer:customers(id, full_name, phone, customer_code), cashier:profiles!sales_cashier_id_fkey(id, full_name)",
        { count: "exact" }
      )
      .order("created_at", { ascending: false });

    if (query.status && query.status !== "all") {
      builder = builder.in("status", query.status.split(",") as string[]);
    }
    if (query.from) builder = builder.gte("created_at", `${query.from}T00:00:00+03:00`);
    if (query.to) builder = builder.lte("created_at", `${query.to}T23:59:59+03:00`);
    if (query.customer_id) builder = builder.eq("customer_id", query.customer_id);
    if (query.search) {
      const term = query.search.replace(/[%_,]/g, "");
      builder = builder.ilike("sale_number", `%${term}%`);
    }

    const { data, error, count } = await builder.range(pagination.from, pagination.to);
    if (error) throw new Error(error.message);

    return apiSuccess(paginated(data ?? [], pagination.page, pagination.pageSize, count ?? 0));
  } catch (error) {
    return handleApiError(error, "sales-list");
  }
}
