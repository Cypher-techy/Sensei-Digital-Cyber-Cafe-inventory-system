"use client";

import * as React from "react";
import { useActionState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Loader2, UserPlus } from "lucide-react";
import { signUpAction, type AuthActionState } from "@/lib/auth/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: AuthActionState = { ok: false };

export function RegisterForm() {
  const [state, action, pending] = useActionState(signUpAction, initialState);

  if (state.ok) {
    return (
      <div className="space-y-4 rounded-xl border border-success/30 bg-success/8 p-4">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
          <div className="space-y-1">
            <p className="font-medium">Account created</p>
            <p className="text-sm text-muted-foreground">{state.message}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button asChild className="flex-1">
            <Link href="/login">Go to sign in</Link>
          </Button>
          {/* No "open the app" shortcut: until the address is confirmed there is no
              session to open it with, and offering one is how people concluded the
              system was broken. */}
        </div>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4" noValidate>
      {state.message ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{state.message}</span>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="full_name">Full name</Label>
        <Input id="full_name" name="full_name" autoComplete="name" placeholder="Jane Wanjiku" required />
        {state.fieldErrors?.full_name?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.full_name[0]}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="email">Email address</Label>
        <Input id="email" name="email" type="email" autoComplete="email" autoCapitalize="none" placeholder="you@example.com" required />
        {state.fieldErrors?.email?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.email[0]}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="phone">Phone (optional)</Label>
        <Input id="phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" />
        {state.fieldErrors?.phone?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.phone[0]}</p>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <Input id="password" name="password" type="password" autoComplete="new-password" required />
          {state.fieldErrors?.password?.[0] ? (
            <p className="text-xs text-destructive">{state.fieldErrors.password[0]}</p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirm_password">Confirm password</Label>
          <Input id="confirm_password" name="confirm_password" type="password" autoComplete="new-password" required />
          {state.fieldErrors?.confirm_password?.[0] ? (
            <p className="text-xs text-destructive">{state.fieldErrors.confirm_password[0]}</p>
          ) : null}
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Use at least 8 characters with a mix of letters and numbers. Roles are assigned by the owner after your email
        is confirmed.
      </p>

      <Button type="submit" className="w-full" size="lg" disabled={pending}>
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <UserPlus className="size-4" aria-hidden />}
        {pending ? "Creating account…" : "Create account"}
      </Button>
    </form>
  );
}
