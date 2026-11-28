/**
 * GET  /api/v1/expenses
 * POST /api/v1/expenses — recorded by managers (or self-recorded, pending approval)
 */
import { expenseQuerySchema, expenseSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, apiSuccess, handleApiError, paginated, parsePagination, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager"]);
    const url = new URL(request.url);
    const query = expenseQuerySchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      category_id: url.searchParams.get("category_id") ?? undefined,
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      page_size: url.searchParams.get("page_size") ?? undefined,
    });
    const pagination = parsePagination(new URLSearchParams({ page: String(query.page), page_size: String(query.page_size) }));

    let builder = supabase
      .from("expenses")
      .select(
        "id, expense_number, description, amount, payment_method, reference, expense_date, status, attachment_url, approved_at, notes, created_at, category:expense_categories(id, name), recorder:profiles!expenses_recorded_by_fkey(full_name)",
        { count: "exact" }
      )
      .order("expense_date", { ascending: false });

    if (query.status !== "all") builder = builder.eq("status", query.status);
    if (query.category_id) builder = builder.eq("category_id", query.category_id);
    if (query.from) builder = builder.gte("expense_date", query.from);
    if (query.to) builder = builder.lte("expense_date", query.to);

    const { data, error, count } = await builder.range(pagination.from, pagination.to);
    if (error) throw new Error(error.message);

    return apiSuccess(paginated(data ?? [], query.page, query.page_size, count ?? 0));
  } catch (error) {
    return handleApiError(error, "expenses-list");
  }
}

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager"]);
    const input = expenseSchema.parse(await readJson(request));

    const { data: settings } = await supabase
      .from("business_settings")
      .select("require_expense_approval_above")
      .maybeSingle();

    const threshold = Number(settings?.require_expense_approval_above ?? 2000);
    const needsApproval = input.amount > threshold;

    const { data, error } = await supabase
      .from("expenses")
      .insert({
        expense_number: `EXP-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(Math.random() * 9000 + 1000)}`,
        category_id: input.category_id,
        description: input.description,
        amount: input.amount,
        payment_method: input.payment_method,
        reference: input.reference ?? null,
        supplier_id: input.supplier_id,
        expense_date: input.expense_date ?? new Date().toISOString().slice(0, 10),
        status: needsApproval ? "pending_approval" : "approved",
        attachment_url: input.attachment_url ?? null,
        recorded_by: userId,
        approved_by: needsApproval ? null : userId,
        approved_at: needsApproval ? null : new Date().toISOString(),
        notes: input.notes ?? null,
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    // Approved straight away: post the accounting entry now.
    if (!needsApproval) {
      await supabase.rpc("post_expense_journal", { p_expense_id: data.id });
    }

    return apiCreated({ expense: data, requires_approval: needsApproval });
  } catch (error) {
    return handleApiError(error, "expense-create");
  }
}
