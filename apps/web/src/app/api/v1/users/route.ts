/** GET /api/v1/users — staff directory with roles (admin and owner). */
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { supabase } = await requireSession(["owner", "admin"]);
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name, email, phone, role, status, last_login_at, created_at")
      .order("role")
      .order("full_name");
    if (error) throw new Error(error.message);
    return apiSuccess({ users: data ?? [] });
  } catch (error) {
    return handleApiError(error, "users-list");
  }
}
