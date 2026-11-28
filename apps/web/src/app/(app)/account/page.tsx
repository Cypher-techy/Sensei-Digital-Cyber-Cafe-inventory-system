import type { Metadata } from "next";
import { AccountView } from "@/components/shared/account-view";

export const metadata: Metadata = { title: "Account" };

export default function Page() {
  return <AccountView />;
}
