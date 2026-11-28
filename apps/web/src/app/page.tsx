import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";

/** The root simply routes people to the right place. */
export default async function HomePage() {
  const session = await getSession();

  if (!session.user) redirect("/login");
  if (!session.isConfigured) redirect("/setup");
  if (!session.isActive) redirect("/account/suspended");

  redirect("/dashboard");
}
