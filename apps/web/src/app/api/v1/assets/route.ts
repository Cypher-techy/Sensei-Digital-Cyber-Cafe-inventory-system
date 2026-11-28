/** GET/POST /api/v1/assets */
import { assetSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, apiSuccess, handleApiError, paginated, parsePagination, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession();
    const url = new URL(request.url);
    const pagination = parsePagination(url.searchParams);
    const category = url.searchParams.get("category");
    const status = url.searchParams.get("status");

    let builder = supabase
      .from("assets")
      .select("id, asset_number, name, category, serial_number, model, location, purchase_date, purchase_cost, current_value, warranty_expiry, condition, status, total_repair_cost, notes", { count: "exact" })
      .order("created_at", { ascending: false });

    if (category && category !== "all") builder = builder.eq("category", category);
    if (status && status !== "all") builder = builder.eq("status", status);

    const { data, error, count } = await builder.range(pagination.from, pagination.to);
    if (error) throw new Error(error.message);

    return apiSuccess(paginated(data ?? [], pagination.page, pagination.pageSize, count ?? 0));
  } catch (error) {
    return handleApiError(error, "assets-list");
  }
}

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager"]);
    const input = assetSchema.parse(await readJson(request));

    const { data, error } = await supabase
      .from("assets")
      .insert({
        ...input,
        current_value: input.purchase_cost,
        created_by: userId,
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return apiCreated({ asset: data });
  } catch (error) {
    return handleApiError(error, "asset-create");
  }
}
