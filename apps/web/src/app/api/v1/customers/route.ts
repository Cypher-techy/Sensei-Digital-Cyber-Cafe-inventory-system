/** GET/POST /api/v1/customers */
import { customerQuerySchema, customerSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, apiSuccess, handleApiError, paginated, parsePagination, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const url = new URL(request.url);
    const query = customerQuerySchema.parse({
      search: url.searchParams.get("search") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      page_size: url.searchParams.get("page_size") ?? undefined,
      has_credit: url.searchParams.get("has_credit") ?? undefined,
    });
    const pagination = parsePagination(new URLSearchParams({ page: String(query.page), page_size: String(query.page_size) }));

    let builder = supabase
      .from("customers")
      .select(
        "id, customer_code, full_name, phone, email, company_name, credit_enabled, credit_limit, outstanding_balance, loyalty_points, discount_percent, is_active, is_walk_in, created_at",
        { count: "exact" }
      )
      .eq("is_active", true)
      .order("full_name", { ascending: true });

    if (query.search) {
      const term = query.search.replace(/[%_,]/g, "");
      builder = builder.or(`full_name.ilike.%${term}%,phone.ilike.%${term}%,customer_code.ilike.%${term}%`);
    }
    if (query.has_credit) builder = builder.eq("credit_enabled", true);

    const { data, error, count } = await builder.range(pagination.from, pagination.to);
    if (error) throw new Error(error.message);

    return apiSuccess(paginated(data ?? [], query.page, query.page_size, count ?? 0));
  } catch (error) {
    return handleApiError(error, "customers-list");
  }
}

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager", "cashier"]);
    const input = customerSchema.parse(await readJson(request));

    if (input.credit_enabled && input.credit_limit > 0) {
      // Only managers may open a credit account.
      await requireSession(["owner", "admin", "manager"]);
    }

    const { data: sequence } = await supabase
      .from("customers")
      .select("customer_code")
      .like("customer_code", "CUS-%")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const lastNumber = Number.parseInt((sequence?.customer_code ?? "CUS-000000").split("-")[1] ?? "0", 10);
    const customerCode = `CUS-${String(lastNumber + 1).padStart(6, "0")}`;

    const { data, error } = await supabase
      .from("customers")
      .insert({
        customer_code: customerCode,
        full_name: input.full_name,
        phone: input.phone,
        email: input.email || null,
        address: input.address ?? null,
        company_name: input.company_name ?? null,
        kra_pin: input.kra_pin ?? null,
        credit_enabled: input.credit_enabled,
        credit_limit: input.credit_limit,
        discount_percent: input.discount_percent,
        notes: input.notes ?? null,
        created_by: userId,
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);

    return apiCreated({ customer: data });
  } catch (error) {
    return handleApiError(error, "customer-create");
  }
}
