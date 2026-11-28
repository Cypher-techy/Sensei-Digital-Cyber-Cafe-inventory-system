import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { PosScreen } from "@/components/pos/pos-screen";

export const metadata: Metadata = { title: "Point of sale" };

export default async function PosPage() {
  const session = await getSession();

  if (!session.user) redirect("/login");
  if (session.role === "employee") redirect("/jobs");

  return <PosScreen cashierName={session.profile?.full_name ?? "Cashier"} />;
}
