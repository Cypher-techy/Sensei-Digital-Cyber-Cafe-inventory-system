import type { Metadata } from "next";
import { CashView } from "@/components/finance/cash-view";

export const metadata: Metadata = { title: "Cash" };

export default function Page() {
  return <CashView />;
}
