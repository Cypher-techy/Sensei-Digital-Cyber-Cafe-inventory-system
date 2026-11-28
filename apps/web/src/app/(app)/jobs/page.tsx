import type { Metadata } from "next";
import { JobsView } from "@/components/services/jobs-view";

export const metadata: Metadata = { title: "Jobs" };

export default function Page() {
  return <JobsView />;
}
