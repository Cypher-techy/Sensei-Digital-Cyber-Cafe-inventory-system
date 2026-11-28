import { categorySchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { supabase } = await requireSession();
    const { data, error } = await supabase
      .from("categories")
      .select("id, name, slug, description, applies_to, colour, sort_order, is_active")
      .order("sort_order", { ascending: true });
    if (error) throw new Error(error.message);
    return apiSuccess({ categories: data ?? [] });
  } catch (error) {
    return handleApiError(error, "categories-list");
  }
}

export async function POST(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager"]);
    const input = categorySchema.parse(await readJson(request));

    const { data, error } = await supabase.from("categories").insert(input).select("*").single();
    if (error) throw new Error(error.message);

    return apiCreated({ category: data });
  } catch (error) {
    return handleApiError(error, "categories-create");
  }
}
