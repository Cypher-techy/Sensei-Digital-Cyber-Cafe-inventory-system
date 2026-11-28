/** GET/PATCH /api/v1/products/[id] */
import { productUpdateSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requireSession();
    const { id } = await context.params;

    const [product, barcodes, movements] = await Promise.all([
      supabase.from("products").select("*, category:categories(id, name), unit:units(id, code, name)").eq("id", id).maybeSingle(),
      supabase.from("product_barcodes").select("id, barcode, is_primary").eq("product_id", id),
      supabase
        .from("stock_movements")
        .select("id, movement_type, quantity_delta, quantity_after, unit_cost, created_at, reference_type, reason")
        .eq("product_id", id)
        .order("created_at", { ascending: false })
        .limit(20),
    ]);

    if (product.error) throw new Error(product.error.message);
    if (!product.data) throw new Error("Product not found");

    return apiSuccess({
      product: product.data,
      barcodes: barcodes.data ?? [],
      recent_movements: movements.data ?? [],
    });
  } catch (error) {
    return handleApiError(error, "product-get");
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager"]);
    const { id } = await context.params;
    const input = productUpdateSchema.parse(await readJson(request));

    const { barcodes, ...updates } = input;

    const { data, error } = await supabase
      .from("products")
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    if (barcodes) {
      const { error: deleteError } = await supabase.from("product_barcodes").delete().eq("product_id", id);
      if (deleteError) throw new Error(deleteError.message);

      if (barcodes.length > 0) {
        const { error: insertError } = await supabase.from("product_barcodes").insert(
          barcodes.map((barcode, index) => ({ product_id: id, barcode, is_primary: index === 0 }))
        );
        if (insertError) throw new Error(insertError.message);
      }
    }

    return apiSuccess({ product: data });
  } catch (error) {
    return handleApiError(error, "product-update");
  }
}
