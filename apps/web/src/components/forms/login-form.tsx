"use client";

import * as React from "react";
import { useActionState } from "react";
import { AlertCircle, Eye, EyeOff, Loader2, LogIn, Mail } from "lucide-react";
import { resendConfirmationAction, signInAction, type AuthActionState } from "@/lib/auth/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: AuthActionState = { ok: false };

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signInAction, initialState);
  const [showPassword, setShowPassword] = React.useState(false);
  const [emailValue, setEmailValue] = React.useState("");

  const emailError = state.fieldErrors?.email?.[0];
  const passwordError = state.fieldErrors?.password?.[0];

  // "Email not confirmed" is the one failure with a self-service way out, so the form
  // offers it in place instead of sending the person elsewhere to look for it.
  const needsConfirmation = Boolean(state.message && /not been confirmed|not confirmed yet/i.test(state.message));
  const [resend, resendAction, resending] = useActionState(resendConfirmationAction, initialState);

  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="next" value={next} />

      {state.message && !state.ok ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-sm text-destructive"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{state.message}</span>
        </div>
      ) : null}

      {needsConfirmation ? (
        <form action={resendAction} className="rounded-lg border border-border bg-muted/50 p-3">
          <input type="hidden" name="email" value={emailValue} />
          <p className="text-xs text-muted-foreground">
            Confirmation email missing? We can send it again.
          </p>
          {resend.ok ? (
            <p className="mt-2 text-xs text-success">{resend.message}</p>
          ) : (
            <Button type="submit" variant="outline" size="sm" className="mt-2 w-full" disabled={resending}>
              {resending ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <Mail className="size-3.5" aria-hidden />
              )}
              {resending ? "Sending…" : "Resend confirmation"}
            </Button>
          )}
          {resend.ok ? null : resend.message ? (
            <p className="mt-2 text-xs text-destructive">{resend.message}</p>
          ) : null}
        </form>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="email">Email address</Label>
        <Input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          placeholder="you@senseidigital.co.ke"
          aria-invalid={Boolean(emailError)}
          value={emailValue}
          onChange={(event) => setEmailValue(event.target.value)}
          required
        />
        {emailError ? <p className="text-xs text-destructive">{emailError}</p> : null}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="password">Password</Label>
          <button
            type="button"
            onClick={() => setShowPassword((value) => !value)}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {showPassword ? <EyeOff className="size-3.5" aria-hidden /> : <Eye className="size-3.5" aria-hidden />}
            {showPassword ? "Hide" : "Show"}
          </button>
        </div>
        <Input
          id="password"
          name="password"
          type={showPassword ? "text" : "password"}
          autoComplete="current-password"
          placeholder="••••••••"
          aria-invalid={Boolean(passwordError)}
          required
        />
        {passwordError ? <p className="text-xs text-destructive">{passwordError}</p> : null}
      </div>

      <Button type="submit" className="w-full" size="lg" disabled={pending}>
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <LogIn className="size-4" aria-hidden />}
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
