/** GET/PATCH /api/v1/settings — business configuration. Owner-only writes. */
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({
  business_name: z.string().trim().min(2).max(160).optional(),
  legal_name: z.string().trim().max(160).nullable().optional(),
  phone: z.string().trim().max(20).nullable().optional(),
  email: z.string().trim().email().nullable().optional(),
  address_line: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  receipt_prefix: z.string().trim().min(2).max(8).optional(),
  receipt_footer: z.string().trim().max(300).nullable().optional(),
  logo_url: z.string().url().nullable().optional(),
  low_stock_threshold: z.coerce.number().min(0).optional(),
  allow_negative_stock: z.boolean().optional(),
  pending_sale_expiry_minutes: z.coerce.number().int().min(5).max(240).optional(),
  max_discount_percent_cashier: z.coerce.number().min(0).max(100).optional(),
  max_discount_percent_manager: z.coerce.number().min(0).max(100).optional(),
  mpesa_enabled: z.boolean().optional(),
  mpesa_shortcode: z.string().trim().max(12).nullable().optional(),
  mpesa_environment: z.enum(["sandbox", "production"]).optional(),
});

export async function GET() {
  try {
    const { supabase } = await requireSession();
    const { data, error } = await supabase.from("business_settings").select("*").maybeSingle();
    if (error) throw new Error(error.message);
    return apiSuccess({ settings: data });
  } catch (error) {
    return handleApiError(error, "settings");
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase } = await requireSession(["owner"]);
    const input = schema.parse(await readJson(request));

    const { data, error } = await supabase
      .from("business_settings")
      .update({ ...input, updated_at: new Date().toISOString() })
      .eq("id", true)
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    return apiSuccess({ settings: data });
  } catch (error) {
    return handleApiError(error, "settings-update");
  }
}
