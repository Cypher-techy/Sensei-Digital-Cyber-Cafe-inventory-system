import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { permissionsForRole } from "@/lib/auth/permissions";
import { apiSessionPayload } from "@/lib/auth/session-payload";
import { ROLE_LABELS } from "@sensei/shared";
import { SessionProvider } from "@/components/providers/session-provider";
import { AppShell } from "@/components/layout/app-shell";

export const dynamic = "force-dynamic";

/**
 * Authenticated application shell.
 *
 * The session is resolved on the server (so a signed-out visitor never sees a
 * flash of the dashboard), then handed to the client provider which refreshes
 * it in the background.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();

  if (!session.isConfigured) redirect("/setup");
  if (!session.user) redirect("/login");
  if (!session.profile || !session.isActive) redirect("/account/suspended");

  const initialSession = await apiSessionPayload();

  return (
    <SessionProvider initialSession={initialSession}>
      <AppShell
        user={{
          id: session.profile.id,
          fullName: session.profile.full_name || session.profile.email || "Staff member",
          email: session.profile.email,
          role: session.profile.role,
          roleLabel: ROLE_LABELS[session.profile.role],
          avatarUrl: session.profile.avatar_url,
        }}
        permissions={permissionsForRole(session.profile.role)}
      >
        {children}
      </AppShell>
    </SessionProvider>
  );
}
