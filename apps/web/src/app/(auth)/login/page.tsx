import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { LoginForm } from "@/components/forms/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const session = await getSession();
  const { next } = await searchParams;

  if (session.user && session.isActive) redirect("/dashboard");

  return (
    <div className="space-y-7">
      <header className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
        <p className="text-sm text-muted-foreground">Use the staff account provided by the owner.</p>
      </header>

      <LoginForm next={next ?? "/dashboard"} />

      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          No account yet?{" "}
          <Link href="/register" className="font-medium text-primary underline-offset-4 hover:underline">
            Create one
          </Link>{" "}
          — new accounts start with employee access.
        </p>
        <p className="text-xs text-muted-foreground">
          Forgotten your password?{" "}
          <Link href="/forgot-password" className="font-medium text-primary underline-offset-4 hover:underline">
            Reset it by email
          </Link>
        </p>
      </div>
    </div>
  );
}
