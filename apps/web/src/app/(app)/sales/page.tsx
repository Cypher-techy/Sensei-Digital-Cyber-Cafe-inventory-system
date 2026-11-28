import type { Metadata } from "next";
import { SalesView } from "@/components/pos/sales-view";

export const metadata: Metadata = { title: "Sales" };

export default function SalesPage() {
  return <SalesView />;
}
