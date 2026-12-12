"use server";

/**
 * Authentication server actions.
 *
 * Sign-in, sign-up and password reset all go through Supabase Auth on the
 * server so the browser never handles raw tokens. New accounts always receive
 * the employee role (enforced by a database trigger).
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { friendlyAuthError, isConfigurationError, passwordSchema, signInSchema, signUpSchema } from "@sensei/shared";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getServerEnv, tryGetServerEnv } from "@/lib/env";

export interface AuthActionState {
  ok: boolean;
  message?: string;
  fieldErrors?: Record<string, string[]>;
}

function firstError(error: z.ZodError): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
  }
  return fieldErrors;
}

export async function signInAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { ok: false, fieldErrors: firstError(parsed.error), message: "Please check the highlighted fields." };
  }

  if (!tryGetServerEnv().ok) {
    return { ok: false, message: "The system is not configured yet. Ask the administrator to set the environment variables." };
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    // A broken deployment or an unreachable project is not a wrong password. Say which
    // it is, in words the owner can act on, instead of echoing provider text.
    if (isConfigurationError(error)) {
      return { ok: false, message: friendlyAuthError(error) };
    }

    const message = /invalid login credentials/i.test(error.message)
      ? "That email and password combination is not correct."
      : /email not confirmed/i.test(error.message)
        ? "This email address has not been confirmed yet."
        : friendlyAuthError(error);
    return { ok: false, message };
  }

  // Touch the profile so "last seen" is accurate, then check the account state.
  const { data: profile } = await supabase
    .from("profiles")
    .select("status, must_change_password")
    .eq("id", data.user.id)
    .maybeSingle();

  await supabase.from("profiles").update({ last_login_at: new Date().toISOString() }).eq("id", data.user.id);

  if (profile?.status && profile.status !== "active") {
    await supabase.auth.signOut();
    return {
      ok: false,
      message:
        profile.status === "suspended"
          ? "This account is suspended. Please speak to the owner."
          : "This account has been deactivated.",
    };
  }

  revalidatePath("/", "layout");

  const next = String(formData.get("next") ?? "/dashboard");
  redirect(next.startsWith("/") ? next : "/dashboard");
}

export async function signUpAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const parsed = signUpSchema.safeParse({
    full_name: formData.get("full_name"),
    email: formData.get("email"),
    phone: formData.get("phone") || undefined,
    password: formData.get("password"),
    confirm_password: formData.get("confirm_password"),
  });

  if (!parsed.success) {
    return { ok: false, fieldErrors: firstError(parsed.error), message: "Please check the highlighted fields." };
  }

  if (!tryGetServerEnv().ok) {
    return { ok: false, message: "The system is not configured yet." };
  }

  const supabase = await createServerSupabaseClient();

  let error: { message: string; code?: string; status?: number } | null = null;
  try {
    const result = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: {
        data: {
          full_name: parsed.data.full_name,
          phone: parsed.data.phone ?? undefined,
        },
        emailRedirectTo: `${getServerEnv().appUrl ?? ""}/login`,
      },
    });
    error = result.error;
  } catch (thrown) {
    // supabase-js throws rather than returning for transport failures. A registration
    // must never end in a stack trace or a raw provider string on the form.
    error = {
      message: thrown instanceof Error ? thrown.message : String(thrown),
    };
  }

  if (error) {
    if (isConfigurationError(error)) {
      return {
        ok: false,
        message: `${friendlyAuthError(error)} Nobody can create an account until this is fixed.`,
      };
    }

    const message = /already registered|already exists|user already/i.test(error.message)
      ? "An account with this email already exists. Try signing in instead."
      : /rate limit|too many/i.test(error.message)
        ? "Too many sign-up attempts. Wait a minute, then try again."
        : friendlyAuthError(error);
    return { ok: false, message };
  }

  return {
    ok: true,
    message:
      "Account created with employee access. An owner or administrator can raise your role once your email is confirmed.",
  };
}

export async function forgotPasswordAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return { ok: false, message: "Enter a valid email address." };
  }

  if (!tryGetServerEnv().ok) {
    return { ok: false, message: "The system is not configured yet." };
  }

  const supabase = await createServerSupabaseClient();
  const env = getServerEnv();

  try {
    await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${env.appUrl ?? ""}/reset-password`,
    });
  } catch (thrown) {
    const failure = { message: thrown instanceof Error ? thrown.message : String(thrown) };
    if (isConfigurationError(failure)) return { ok: false, message: friendlyAuthError(failure) };
    // Never confirm whether an address exists; log the real reason server-side.
    console.error("[auth] password reset failed", failure.message);
  }

  // Always the same message: never reveal whether an address is registered.
  return {
    ok: true,
    message: "If that email belongs to a staff account, a reset link is on its way.",
  };
}

export async function resetPasswordAction(_prev: AuthActionState, formData: FormData): Promise<AuthActionState> {
  const parsed = z
    .object({
      password: passwordSchema,
      confirm_password: z.string(),
    })
    .refine((value) => value.password === value.confirm_password, {
      message: "Passwords do not match",
      path: ["confirm_password"],
    })
    .safeParse({
      password: formData.get("password"),
      confirm_password: formData.get("confirm_password"),
    });

  if (!parsed.success) {
    return { ok: false, fieldErrors: firstError(parsed.error), message: "Please check the highlighted fields." };
  }

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });

  if (error) {
    return { ok: false, message: error.message };
  }

  await supabase.from("profiles").update({ must_change_password: false }).eq("id", (await supabase.auth.getUser()).data.user?.id ?? "");

  revalidatePath("/", "layout");
  redirect("/dashboard");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createServerSupabaseClient();
  await supabase.auth.signOut();
  revalidatePath("/", "layout");
  redirect("/login");
}
