import type { Metadata } from "next";
import Link from "next/link";
import { Database, ShieldAlert } from "lucide-react";
import { getSession } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Account unavailable", robots: { index: false, follow: false } };

/**
 * Shown when a signed-in person cannot use the app.
 *
 * Three different situations used to render as "This account is deactivated":
 *   * the status really is suspended or deactivated (an owner decision),
 *   * there is no profile row at all,
 *   * the profile could not be read because the schema is not applied or a grant is
 *     missing.
 *
 * Only the first is about the person. The other two are the installer's problem, and
 * telling someone their account was disabled when the database was never set up sends
 * them to bother the owner about something the owner did not do.
 */
export default async function SuspendedPage() {
  const session = await getSession();

  const schemaMissing = session.profileUnavailable;
  const status = session.profile?.status ?? null;
  const noProfile = !session.profile && !session.profileUnavailable;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <span
        className={
          schemaMissing || noProfile
            ? "grid size-14 place-items-center rounded-full bg-warning/15 text-warning"
            : "grid size-14 place-items-center rounded-full bg-destructive/10 text-destructive"
        }
      >
        {schemaMissing || noProfile ? (
          <Database className="size-6" aria-hidden />
        ) : (
          <ShieldAlert className="size-6" aria-hidden />
        )}
      </span>

      {schemaMissing ? (
        <>
          <h1 className="text-xl font-semibold">The database is not ready</h1>
          <p className="text-sm text-muted-foreground">
            Your sign-in worked, but the application data could not be read. This is a
            deployment problem, not a problem with your account — nothing has been
            disabled.
          </p>
          <p className="text-xs text-muted-foreground">
            The migrations in <code className="rounded bg-muted px-1">supabase/migrations</code>{" "}
            have probably not been applied to this project yet
            {session.profileErrorCode ? ` (${session.profileErrorCode})` : ""}. The installer
            should run <code className="rounded bg-muted px-1">supabase db push</code> and
            then <code className="rounded bg-muted px-1">supabase/seed.sql</code>.
          </p>
          <div className="flex gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/setup">Open the setup checklist</Link>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link href="/login">Back to sign in</Link>
            </Button>
          </div>
        </>
      ) : noProfile ? (
        <>
          <h1 className="text-xl font-semibold">No staff profile yet</h1>
          <p className="text-sm text-muted-foreground">
            You are signed in as {session.profile?.email ?? session.user?.email ?? "this account"},
            but there is no profile row for it. The database trigger that creates a profile
            when someone signs up did not run.
          </p>
          <p className="text-xs text-muted-foreground">
            An owner can fix this from the database, or by re-running the migrations and
            signing up again. No sales or records are affected.
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href="/login">Back to sign in</Link>
          </Button>
        </>
      ) : (
        <>
          <h1 className="text-xl font-semibold">
            {status === "suspended" ? "This account is suspended" : "This account is deactivated"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {status === "suspended"
              ? "An owner or administrator has paused access to this account. Any sales already recorded remain intact."
              : "This account no longer has access. Ask the owner to reactivate it if this is a mistake."}
          </p>
          <p className="text-xs text-muted-foreground">
            Signed in as {session.profile?.email ?? session.user?.email ?? "unknown"}. Signing out
            and back in will not change the status.
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href="/login">Back to sign in</Link>
          </Button>
        </>
      )}
    </main>
  );
}
