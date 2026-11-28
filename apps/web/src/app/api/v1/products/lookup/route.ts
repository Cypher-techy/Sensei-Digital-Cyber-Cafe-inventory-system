/** GET /api/v1/products/lookup?barcode= — POS barcode scanning. */
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const barcode = new URL(request.url).searchParams.get("barcode")?.trim();

    if (!barcode) throw new Error("A barcode is required");

    const { data, error } = await supabase
      .from("product_barcodes")
      .select(
        "barcode, product:products(id, sku, name, retail_price, stock_quantity, reserved_quantity, reorder_level, track_stock, is_active, is_sellable, category:categories(name))"
      )
      .eq("barcode", barcode)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data?.product) throw new Error("No product matches this barcode");

    const product = data.product as unknown as {
      is_active: boolean;
      is_sellable: boolean;
      stock_quantity: string;
      reserved_quantity: string;
    };

    if (!product.is_active || !product.is_sellable) {
      throw new Error("This product is not available for sale");
    }

    return apiSuccess({ product: data.product, barcode: data.barcode });
  } catch (error) {
    return handleApiError(error, "products-lookup");
  }
}
