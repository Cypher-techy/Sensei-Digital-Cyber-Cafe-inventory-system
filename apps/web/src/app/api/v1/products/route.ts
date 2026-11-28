/**
 * GET  /api/v1/products  — paginated, searchable catalogue with stock status
 * POST /api/v1/products  — create a product (manager and above)
 */
import { productQuerySchema, productSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, apiSuccess, handleApiError, paginated, parsePagination, readJson } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession();
    const url = new URL(request.url);

    const query = productQuerySchema.parse({
      search: url.searchParams.get("search") ?? undefined,
      category_id: url.searchParams.get("category_id") ?? undefined,
      status: url.searchParams.get("status") ?? "all",
      page: url.searchParams.get("page") ?? undefined,
      page_size: url.searchParams.get("page_size") ?? undefined,
      sort: url.searchParams.get("sort") ?? undefined,
      direction: url.searchParams.get("direction") ?? undefined,
    });

    const pagination = parsePagination(new URLSearchParams({ page: String(query.page), page_size: String(query.page_size) }));

    let builder = supabase
      .from("products")
      .select(
        "id, sku, name, description, category_id, unit_id, image_url, cost_price, retail_price, wholesale_price, stock_quantity, reserved_quantity, reorder_level, track_stock, is_active, is_sellable, created_at, updated_at, category:categories(id, name)",
        { count: "exact" }
      );

    if (query.search) {
      const term = query.search.replace(/[%_]/g, "");
      builder = builder.or(`name.ilike.%${term}%,sku.ilike.%${term}%,description.ilike.%${term}%`);
    }
    if (query.category_id) builder = builder.eq("category_id", query.category_id);

    switch (query.status) {
      case "in_stock":
        builder = builder.eq("is_active", true).gt("stock_quantity", 0);
        break;
      case "low_stock":
        builder = builder.eq("is_active", true).gt("stock_quantity", 0).filter("stock_quantity", "lte", "reorder_level");
        break;
      case "out_of_stock":
        builder = builder.eq("is_active", true).lte("stock_quantity", 0);
        break;
      case "inactive":
        builder = builder.eq("is_active", false);
        break;
      default:
        builder = builder.eq("is_active", true);
    }

    const sortColumn =
      query.sort === "stock" ? "stock_quantity" : query.sort === "price" ? "retail_price" : query.sort === "updated" ? "updated_at" : "name";

    builder = builder.order(sortColumn, { ascending: query.direction === "asc" }).range(pagination.from, pagination.to);

    const { data, error, count } = await builder;
    if (error) throw new Error(error.message);

    const rows = (data ?? []).map((product) => {
      const stock = Number(product.stock_quantity ?? 0);
      const reorder = Number(product.reorder_level ?? 0);
      const reserved = Number(product.reserved_quantity ?? 0);
      const status = !product.track_stock
        ? "untracked"
        : stock <= 0
          ? "out_of_stock"
          : stock <= reorder
            ? "low_stock"
            : "in_stock";
      return { ...product, stock_status: status, available_quantity: String(Math.max(stock - reserved, 0)) };
    });

    return apiSuccess(paginated(rows, query.page, query.page_size, count ?? rows.length));
  } catch (error) {
    return handleApiError(error, "products-list");
  }
}

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager"]);
    const input = productSchema.parse(await readJson(request));

    const { data, error } = await supabase
      .from("products")
      .insert({
        sku: input.sku,
        name: input.name,
        description: input.description ?? null,
        category_id: input.category_id,
        unit_id: input.unit_id,
        image_url: input.image_url ?? null,
        cost_price: input.cost_price,
        retail_price: input.retail_price,
        wholesale_price: input.wholesale_price ?? null,
        reorder_level: input.reorder_level,
        track_stock: input.track_stock,
        is_active: input.is_active,
        is_sellable: input.is_sellable,
        // Stock always starts at zero; opening stock is recorded as a movement.
        created_by: userId,
      })
      .select("id, sku, name, retail_price, stock_quantity")
      .single();

    if (error) throw new Error(error.message);

    if (input.barcodes && input.barcodes.length > 0) {
      const { error: barcodeError } = await supabase.from("product_barcodes").insert(
        input.barcodes.map((barcode, index) => ({
          product_id: data.id,
          barcode,
          is_primary: index === 0,
        }))
      );
      if (barcodeError) throw new Error(barcodeError.message);
    }

    return apiCreated({ product: data });
  } catch (error) {
    return handleApiError(error, "products-create");
  }
}
