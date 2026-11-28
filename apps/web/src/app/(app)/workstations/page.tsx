import type { Metadata } from "next";
import { WorkstationsView } from "@/components/services/workstations-view";

export const metadata: Metadata = { title: "Workstations" };

export default function Page() {
  return <WorkstationsView />;
}
