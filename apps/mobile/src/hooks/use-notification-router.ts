/**
 * Routes a tapped push notification to the record it is about.
 *
 * Runs inside the signed-in layout so the router is mounted. Also handles the case
 * where the app was cold-started by a notification tap.
 */
import * as React from "react";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useAuth } from "@/lib/auth";

interface NotificationData {
  sale_id?: string;
  job_id?: string;
  expense_id?: string;
  route?: string;
}

export function useNotificationRouter(): void {
  const router = useRouter();
  const { status } = useAuth();

  React.useEffect(() => {
    if (status !== "signed-in") return;

    const handleData = (data: NotificationData | null | undefined) => {
      if (!data) return;

      if (data.sale_id) {
        router.push({ pathname: "/sales/[id]", params: { id: data.sale_id } });
        return;
      }
      if (data.expense_id) {
        router.push("/approvals");
        return;
      }
      if (data.job_id) {
        router.push("/jobs");
        return;
      }
      if (data.route) {
        router.push(data.route as never);
      }
    };

    // Cold start: the app was opened by tapping a notification.
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (!response) return;
      handleData(response.notification.request.content.data as NotificationData);
    });

    const tapped = Notifications.addNotificationResponseReceivedListener((response) => {
      handleData(response.notification.request.content.data as NotificationData);
    });

    return () => {
      tapped.remove();
    };
  }, [router, status]);
}
