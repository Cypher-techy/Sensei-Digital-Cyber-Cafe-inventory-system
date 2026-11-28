import type { Metadata } from "next";
import { NotificationPreferencesView } from "@/components/shared/notification-preferences-view";

export const metadata: Metadata = { title: "Notification preferences" };

export default function Page() {
  return <NotificationPreferencesView />;
}
