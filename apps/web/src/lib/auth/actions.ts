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

/** Shown after a sign-up or a resend; the address itself is never echoed back as HTML. */
const INBOX_MESSAGE =
  "Check your inbox for a confirmation link. It can take a minute to arrive — look in spam "
  + "if it does not, and use \"Resend confirmation\" if it still has not appeared.";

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
        ? "This email address has not been confirmed yet. Use \"Resend confirmation\" below "
          + "to get a new link, or ask the owner to confirm your account."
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

    // Supabase returns an "error" for an address that exists but was never confirmed,
    // *after* re-sending the confirmation email (when it is configured to). From the
    // person's point of view that is not a failure: the account exists and a link is on
    // its way. Treating it as an error left them on a form with no way forward.
    if (error && /already registered|already exists|user already/i.test(error.message)) {
      return { ok: true, message: INBOX_MESSAGE };
    }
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
    message: `Account created with employee access. ${INBOX_MESSAGE} An owner can raise your role once you have signed in.`,
  };
}

/**
 * Resends the confirmation email for an account that exists but was never confirmed.
 *
 * Deliberately says the same thing whether or not the address exists: confirming an
 * account is not a way to discover who has one. The owner is the escape hatch when
 * email delivery is unreliable, so the message names that route too.
 */
export async function resendConfirmationAction(
  _prev: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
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
    const { error } = await supabase.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo: `${env.appUrl ?? ""}/login` },
    });

    if (error && isConfigurationError(error)) {
      return { ok: false, message: friendlyAuthError(error) };
    }

    // A missing user or a rate limit is logged, not disclosed.
    if (error) {
      console.info("[auth] resend confirmation not sent", { message: error.message });
    }
  } catch (thrown) {
    const failure = { message: thrown instanceof Error ? thrown.message : String(thrown) };
    if (isConfigurationError(failure)) return { ok: false, message: friendlyAuthError(failure) };
    console.error("[auth] resend confirmation failed", failure.message);
  }

  return {
    ok: true,
    message:
      "If that address has an unconfirmed account, a new confirmation link is on its way. "
      + "If it never arrives, ask the owner to confirm the account or to switch off email "
      + "confirmation for this project (Supabase → Authentication → Providers → Email).",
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
