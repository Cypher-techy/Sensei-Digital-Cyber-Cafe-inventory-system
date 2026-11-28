import { supplierSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager"]);
    const { id } = await context.params;
    const input = supplierSchema.partial().parse(await readJson(request));

    const { data, error } = await supabase
      .from("suppliers")
      .update({ ...input, email: input.email ?? null })
      .eq("id", id)
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return apiSuccess({ supplier: data });
  } catch (error) {
    return handleApiError(error, "supplier-update");
  }
}
