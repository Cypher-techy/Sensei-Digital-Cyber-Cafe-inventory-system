/**
 * GET  /api/v1/purchases — purchase orders with delivery progress
 * POST /api/v1/purchases — create a PO (stock does NOT change here)
 */
import { purchaseOrderSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, apiSuccess, handleApiError, paginated, parsePagination, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager"]);
    const url = new URL(request.url);
    const pagination = parsePagination(url.searchParams);
    const status = url.searchParams.get("status");

    let builder = supabase
      .from("purchase_orders")
      .select(
        "id, po_number, status, order_date, expected_date, subtotal, total, amount_paid, balance, created_at, supplier:suppliers(id, name), items:purchase_order_items(id, quantity_ordered, quantity_received)",
        { count: "exact" }
      )
      .order("created_at", { ascending: false });

    if (status && status !== "all") builder = builder.eq("status", status);

    const { data, error, count } = await builder.range(pagination.from, pagination.to);
    if (error) throw new Error(error.message);

    return apiSuccess(paginated(data ?? [], pagination.page, pagination.pageSize, count ?? 0));
  } catch (error) {
    return handleApiError(error, "purchases-list");
  }
}

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager"]);
    const input = purchaseOrderSchema.parse(await readJson(request));

    const subtotal = input.items.reduce((total, item) => total + item.quantity_ordered * item.unit_cost - item.discount_amount, 0);

    const { data: order, error } = await supabase
      .from("purchase_orders")
      .insert({
        po_number: `PO-${Date.now().toString().slice(-8)}`,
        supplier_id: input.supplier_id,
        status: "submitted",
        expected_date: input.expected_date ?? null,
        subtotal: Math.round(subtotal * 100) / 100,
        total: Math.round(subtotal * 100) / 100,
        balance: Math.round(subtotal * 100) / 100,
        notes: input.notes ?? null,
        created_by: userId,
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    const { error: itemsError } = await supabase.from("purchase_order_items").insert(
      input.items.map((item) => ({
        purchase_order_id: order.id,
        product_id: item.product_id,
        description: item.description ?? null,
        quantity_ordered: item.quantity_ordered,
        unit_cost: item.unit_cost,
        discount_amount: item.discount_amount,
      }))
    );

    if (itemsError) throw new Error(itemsError.message);

    return apiCreated({ purchase: order });
  } catch (error) {
    return handleApiError(error, "purchase-create");
  }
}
