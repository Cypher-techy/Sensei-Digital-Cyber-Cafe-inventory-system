/**
 * POST /api/v1/users/invite
 *
 * Creates a Supabase Auth user with a temporary password and the requested role.
 * Owner/admin only. The new account is created as employee by RLS/trigger and
 * then promoted through the audited set_profile_role() function.
 */
import { inviteUserSchema, passwordSchema } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiCreated, handleApiError, readJson } from "@/lib/api/responses";
import { createServiceRoleClient, rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function generateTemporaryPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = new Uint8Array(14);
  crypto.getRandomValues(bytes);
  const body = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  return `${body}!7`;
}

export async function POST(request: Request) {
  try {
    const { role: actorRole, supabase } = await requireSession(["owner", "admin"]);
    const input = inviteUserSchema.parse(await readJson(request));

    if (actorRole === "admin" && input.role === "admin") {
      throw new Error("Only the owner can create another administrator");
    }

    const temporaryPassword = generateTemporaryPassword();
    passwordSchema.parse(temporaryPassword);

    const admin = createServiceRoleClient();

    const { data: created, error } = await admin.auth.admin.createUser({
      email: input.email,
      password: temporaryPassword,
      email_confirm: true,
      user_metadata: {
        full_name: input.full_name,
        phone: input.phone ?? undefined,
      },
    });

    if (error) throw new Error(error.message);
    if (!created.user) throw new Error("The account could not be created");

    // The trigger has created an employee profile; promote through the audit path.
    if (input.role !== "employee") {
      await rpc(supabase, "set_profile_role", {
        p_profile_id: created.user.id,
        p_new_role: input.role,
        p_reason: "Created by administrator",
      });
    }

    return apiCreated({
      user: {
        id: created.user.id,
        email: input.email,
        full_name: input.full_name,
        role: input.role,
        temporary_password: temporaryPassword,
      },
      message:
        "Account created. Share the temporary password securely; the user should change it after signing in.",
    });
  } catch (error) {
    return handleApiError(error, "users-invite");
  }
}
