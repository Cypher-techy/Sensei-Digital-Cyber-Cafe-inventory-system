import type { Metadata } from "next";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { getSession } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Account unavailable" };

export default async function SuspendedPage() {
  const session = await getSession();
  const status = session.profile?.status ?? "deactivated";

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-destructive/10 text-destructive">
        <ShieldAlert className="size-6" aria-hidden />
      </span>
      <h1 className="text-xl font-semibold">
        {status === "suspended" ? "This account is suspended" : "This account is deactivated"}
      </h1>
      <p className="text-sm text-muted-foreground">
        {status === "suspended"
          ? "An owner or administrator has paused access to this account. Any sales already recorded remain intact."
          : "This account no longer has access. Ask the owner to reactivate it if this is a mistake."}
      </p>
      <p className="text-xs text-muted-foreground">
        Signed in as {session.profile?.email ?? "unknown"}. Signing out and back in will not change the status.
      </p>
      <Button asChild variant="outline" size="sm">
        <Link href="/login">Back to sign in</Link>
      </Button>
    </main>
  );
}
