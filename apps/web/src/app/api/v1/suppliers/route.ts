/** GET/POST /api/v1/suppliers */
import { supplierSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager"]);
    const { data, error } = await supabase
      .from("suppliers")
      .select("id, supplier_code, name, contact_name, phone, email, address, payment_terms_days, credit_limit, balance, is_active")
      .order("name");
    if (error) throw new Error(error.message);
    return apiSuccess({ suppliers: data ?? [] });
  } catch (error) {
    return handleApiError(error, "suppliers-list");
  }
}

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager"]);
    const input = supplierSchema.parse(await readJson(request));

    const { data, error } = await supabase
      .from("suppliers")
      .insert({
        supplier_code: input.supplier_code,
        name: input.name,
        contact_name: input.contact_name ?? null,
        phone: input.phone,
        email: input.email || null,
        address: input.address ?? null,
        city: input.city ?? null,
        kra_pin: input.kra_pin ?? null,
        payment_terms_days: input.payment_terms_days,
        credit_limit: input.credit_limit,
        is_active: input.is_active,
        created_by: userId,
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    return apiCreated({ supplier: data });
  } catch (error) {
    return handleApiError(error, "supplier-create");
  }
}
