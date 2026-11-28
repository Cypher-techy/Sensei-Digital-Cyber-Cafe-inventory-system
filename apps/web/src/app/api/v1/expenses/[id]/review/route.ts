/** POST /api/v1/expenses/[id]/review — approve or reject (manager and above). */
import { expenseReviewSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager"]);
    const { id } = await context.params;
    const input = expenseReviewSchema.parse(await readJson(request));

    if (!["approved", "rejected"].includes(input.status)) {
      throw new Error("Review can only approve or reject an expense");
    }

    if (input.status === "rejected" && !input.rejection_reason) {
      throw new Error("A rejection reason is required");
    }

    const { data, error } = await supabase
      .from("expenses")
      .update({
        status: input.status,
        approved_by: userId,
        approved_at: new Date().toISOString(),
        rejection_reason: input.status === "rejected" ? input.rejection_reason : null,
      })
      .eq("id", id)
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    if (input.status === "approved") {
      await supabase.rpc("post_expense_journal", { p_expense_id: id });
    }

    return apiSuccess({ expense: data });
  } catch (error) {
    return handleApiError(error, "expense-review");
  }
}
