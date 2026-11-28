/** GET/POST /api/v1/services */
import { serviceSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { supabase } = await requireSession();
    const { data, error } = await supabase
      .from("services")
      .select(
        "id, service_code, name, description, category_id, pricing_method, unit_price, minimum_charge, supports_print_options, color_price, bw_price, duplex_surcharge, requires_assignment, estimated_minutes, is_active, is_sellable, sort_order, category:categories(name)"
      )
      .order("sort_order");
    if (error) throw new Error(error.message);
    return apiSuccess({ services: data ?? [] });
  } catch (error) {
    return handleApiError(error, "services-list");
  }
}

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager"]);
    const input = serviceSchema.parse(await readJson(request));

    const { data, error } = await supabase
      .from("services")
      .insert({ ...input, created_by: userId })
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return apiCreated({ service: data });
  } catch (error) {
    return handleApiError(error, "service-create");
  }
}
