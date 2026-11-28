/** GET /api/v1/sales/[id] — full sale with items, payments and receipt. */
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requireSession();
    const { id } = await context.params;

    const { data: sale, error } = await supabase
      .from("sales")
      .select(
        "*, customer:customers(id, full_name, phone, customer_code, outstanding_balance), cashier:profiles!sales_cashier_id_fkey(id, full_name), items:sale_items(*), payments(*)"
      )
      .eq("id", id)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!sale) throw new Error("Sale not found");

    const { data: receipt } = await supabase
      .from("receipts")
      .select("id, receipt_number, format, verification_code, snapshot, printed_count, created_at")
      .eq("sale_id", id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: refunds } = await supabase
      .from("refunds")
      .select("id, refund_number, amount, method, status, reason, created_at")
      .eq("sale_id", id)
      .order("created_at", { ascending: false });

    return apiSuccess({ sale, receipt: receipt ?? null, refunds: refunds ?? [] });
  } catch (error) {
    return handleApiError(error, "sale-get");
  }
}
