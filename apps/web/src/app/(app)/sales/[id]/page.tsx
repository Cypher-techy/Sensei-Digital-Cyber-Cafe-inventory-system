import type { Metadata } from "next";
import { SaleDetailView } from "@/components/pos/sale-detail-view";

export const metadata: Metadata = { title: "Sale" };

export default async function SaleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SaleDetailView saleId={id} />;
}
