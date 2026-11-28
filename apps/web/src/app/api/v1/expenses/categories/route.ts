import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { supabase } = await requireSession();
    const { data, error } = await supabase
      .from("expense_categories")
      .select("id, name, slug, account_id, is_active, sort_order")
      .eq("is_active", true)
      .order("sort_order");
    if (error) throw new Error(error.message);
    return apiSuccess({ categories: data ?? [] });
  } catch (error) {
    return handleApiError(error, "expense-categories");
  }
}
