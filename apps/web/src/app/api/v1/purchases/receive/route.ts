/**
 * POST /api/v1/purchases/receive — post a goods receipt.
 *
 * Creating a purchase order never increases stock; only posting a goods receipt
 * does, and it does so through post_goods_receipt() so inventory, supplier
 * balances and accounting stay consistent.
 */
import { goodsReceiptSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, handleApiError, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager"]);
    const input = goodsReceiptSchema.parse(await readJson(request));

    const { data: receipt, error } = await supabase
      .from("goods_receipts")
      .insert({
        grn_number: `GRN-${Date.now().toString().slice(-8)}`,
        purchase_order_id: input.purchase_order_id,
        supplier_id: input.supplier_id,
        status: "draft",
        received_date: input.received_date ?? new Date().toISOString().slice(0, 10),
        invoice_number: input.invoice_number ?? null,
        notes: input.notes ?? null,
        received_by: userId,
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    const { error: itemsError } = await supabase.from("goods_receipt_items").insert(
      input.items.map((item) => ({
        goods_receipt_id: receipt.id,
        purchase_order_item_id: item.purchase_order_item_id,
        product_id: item.product_id,
        quantity_received: item.quantity_received,
        unit_cost: item.unit_cost,
      }))
    );

    if (itemsError) throw new Error(itemsError.message);

    if (input.post_immediately) {
      const posted = await rpc(supabase, "post_goods_receipt", { p_goods_receipt_id: receipt.id });
      return apiCreated({ goods_receipt: posted, posted: true });
    }

    return apiCreated({ goods_receipt: receipt, posted: false });
  } catch (error) {
    return handleApiError(error, "purchase-receive");
  }
}
