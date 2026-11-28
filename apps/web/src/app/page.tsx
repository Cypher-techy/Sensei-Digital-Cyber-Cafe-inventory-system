import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";

/** The root simply routes people to the right place. */
export default async function HomePage() {
  const session = await getSession();

  // Configuration first: an unconfigured deployment shows /setup, not a login form
  // that cannot possibly succeed.
  if (!session.isConfigured) redirect("/setup");
  if (!session.user) redirect("/login");
  if (!session.isActive) redirect("/account/suspended");

  redirect("/dashboard");
}
