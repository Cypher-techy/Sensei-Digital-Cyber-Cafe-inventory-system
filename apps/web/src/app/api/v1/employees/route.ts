/** GET/POST /api/v1/employees */
import { employeeSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, apiSuccess, handleApiError, readJson } from "@/lib/api/responses";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const { supabase } = await requireSession();
    const { data, error } = await supabase
      .from("employees")
      .select(
        "id, profile_id, employee_number, full_name, job_title, department, phone, email, hire_date, contract_type, basic_salary, is_active, profile:profiles(id, full_name, role, status)"
      )
      .order("is_active", { ascending: false })
      .order("full_name");
    if (error) throw new Error(error.message);
    return apiSuccess({ employees: data ?? [] });
  } catch (error) {
    return handleApiError(error, "employees-list");
  }
}

export async function POST(request: Request) {
  try {
    const { userId, supabase } = await requireSession(["owner", "admin", "manager"]);
    const input = employeeSchema.parse(await readJson(request));

    const { data, error } = await supabase
      .from("employees")
      .insert({
        profile_id: input.profile_id,
        employee_number: input.employee_number,
        full_name: input.full_name,
        job_title: input.job_title ?? null,
        department: input.department ?? null,
        phone: input.phone,
        email: input.email || null,
        national_id: input.national_id ?? null,
        hire_date: input.hire_date ?? new Date().toISOString().slice(0, 10),
        contract_type: input.contract_type,
        basic_salary: input.basic_salary,
        is_active: input.is_active,
        created_by: userId,
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return apiCreated({ employee: data });
  } catch (error) {
    return handleApiError(error, "employee-create");
  }
}
