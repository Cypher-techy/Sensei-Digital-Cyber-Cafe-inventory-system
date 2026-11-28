"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2, LogOut, Save, ShieldCheck, Smartphone, UserRound } from "lucide-react";
import { toast } from "sonner";
import { formatDateTime, ROLE_LABELS } from "@sensei/shared";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "SD";
}

export function AccountView() {
  const { session, refresh } = useSession();
  const router = useRouter();

  const [fullName, setFullName] = React.useState(session?.profile.full_name ?? "");
  const [phone, setPhone] = React.useState(session?.profile.phone ?? "");
  const [savingProfile, setSavingProfile] = React.useState(false);

  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [savingPassword, setSavingPassword] = React.useState(false);

  React.useEffect(() => {
    setFullName(session?.profile.full_name ?? "");
    setPhone(session?.profile.phone ?? "");
  }, [session?.profile.full_name, session?.profile.phone]);

  async function saveProfile() {
    setSavingProfile(true);
    try {
      await apiFetch<{ profile: unknown }>("/me", {
        method: "PATCH",
        body: { full_name: fullName.trim(), phone: phone.trim() || null },
      });
      await refresh();
      toast.success("Profile updated");
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "The profile could not be saved");
    } finally {
      setSavingProfile(false);
    }
  }

  async function changePassword() {
    if (password.length < 8) {
      toast.error("Use at least 8 characters");
      return;
    }
    if (password !== confirmPassword) {
      toast.error("The passwords do not match");
      return;
    }

    setSavingPassword(true);
    try {
      const supabase = getBrowserSupabase();
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw new Error(error.message);
      setPassword("");
      setConfirmPassword("");
      toast.success("Password changed");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The password could not be changed");
    } finally {
      setSavingPassword(false);
    }
  }

  async function signOut() {
    await getBrowserSupabase().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  if (!session) {
    return (
      <div className="mx-auto max-w-2xl">
        <PageHeader title="My account" />
        <Card className="p-6 text-sm text-muted-foreground">Loading your profile…</Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="My account" description="Your profile, password and the devices that receive alerts." />

      <Card>
        <CardContent className="flex flex-wrap items-center gap-4 p-4">
          <Avatar className="size-14">
            {session.profile.avatar_url ? <AvatarImage src={session.profile.avatar_url} alt="" /> : null}
            <AvatarFallback className="bg-brand-600 text-base text-white">{initialsOf(session.profile.full_name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-semibold">{session.profile.full_name || "Unnamed staff member"}</p>
            <p className="truncate text-sm text-muted-foreground">{session.profile.email}</p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <Badge variant={session.profile.role === "owner" ? "default" : "secondary"}>
                <ShieldCheck className="mr-1 size-3" aria-hidden />
                {ROLE_LABELS[session.profile.role]}
              </Badge>
              <Badge variant={session.profile.status === "active" ? "success" : "warning"}>{session.profile.status}</Badge>
              {session.profile.must_change_password ? <Badge variant="warning">Password change required</Badge> : null}
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => void signOut()}>
            <LogOut className="size-4" aria-hidden />
            Sign out
          </Button>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <UserRound className="size-4" aria-hidden />
            Profile
          </CardTitle>
          <CardDescription className="text-xs">
            Your name appears on receipts and in the audit trail. Role and status are controlled by the owner.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="account-name">Full name</Label>
            <Input id="account-name" value={fullName} onChange={(event) => setFullName(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="account-phone">Phone</Label>
            <Input id="account-phone" value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" />
          </div>
          <div className="space-y-1.5">
            <Label>Email</Label>
            <Input value={session.profile.email ?? ""} readOnly disabled />
            <p className="text-xs text-muted-foreground">Email changes require an administrator.</p>
          </div>
          <div className="flex justify-end">
            <Button
              size="sm"
              onClick={() => void saveProfile()}
              disabled={savingProfile || fullName.trim().length < 2}
            >
              {savingProfile ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
              Save profile
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <KeyRound className="size-4" aria-hidden />
            Password
          </CardTitle>
          <CardDescription className="text-xs">
            Use at least 8 characters. Signing in elsewhere is unaffected until those sessions expire.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="new-password">New password</Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-password">Confirm password</Label>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
            </div>
          </div>
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void changePassword()}
              disabled={savingPassword || !password || !confirmPassword}
            >
              {savingPassword ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <KeyRound className="size-4" aria-hidden />}
              Change password
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Smartphone className="size-4" aria-hidden />
            Devices &amp; alerts
          </CardTitle>
          <CardDescription className="text-xs">
            The Android app registers itself here so owner alerts arrive as push notifications.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
            <div>
              <p className="font-medium">This browser</p>
              <p className="text-xs text-muted-foreground">Notifications appear in the bell menu.</p>
            </div>
            <Badge variant="success">Active</Badge>
          </div>
          <Separator />
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Joined {formatDateTime(session.profile.created_at ?? new Date().toISOString())}</span>
            <a href="/notifications/preferences" className="text-primary underline-offset-4 hover:underline">
              Manage notification preferences
            </a>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
