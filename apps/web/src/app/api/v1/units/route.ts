import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { supabase } = await requireSession();
    const { data, error } = await supabase.from("units").select("id, code, name, allows_fraction").order("name");
    if (error) throw new Error(error.message);
    return apiSuccess({ units: data ?? [] });
  } catch (error) {
    return handleApiError(error, "units-list");
  }
}
