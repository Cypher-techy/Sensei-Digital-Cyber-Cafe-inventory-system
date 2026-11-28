/**
 * Expo push delivery.
 *
 * The notification *events* are created inside the business transaction by the
 * database. This module is the second stage: it expands pending events into
 * per-user notifications and delivers them to Expo, recording every attempt.
 *
 * It is safe to run repeatedly: fan-out is unique per (event, recipient) and a
 * processed event is skipped, so a retried cron run cannot duplicate a push.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { rpc } from "@/lib/supabase/server";
import { getServerEnv } from "@/lib/env";

const EXPO_PUSH_ENDPOINT = "https://exp.host/--/api/v2/push/send";
const BATCH_SIZE = 100;

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: "default" | null;
  priority?: "default" | "normal" | "high";
  channelId?: string;
  badge?: number;
  categoryId?: string;
}

interface ExpoTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

export interface DeliverySummary {
  processed_events: number;
  notifications_created: number;
  push_sent: number;
  push_failed: number;
  tokens_deactivated: number;
}

/** Sends one batch to Expo. Returns tickets aligned with the input messages. */
async function sendExpoBatch(messages: ExpoPushMessage[]): Promise<ExpoTicket[]> {
  if (messages.length === 0) return [];

  const env = getServerEnv();
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };
  if (env.expoAccessToken) {
    headers.Authorization = `Bearer ${env.expoAccessToken}`;
  }

  const response = await fetch(EXPO_PUSH_ENDPOINT, {
    method: "POST",
    headers,
    body: JSON.stringify(messages),
    cache: "no-store",
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Expo push failed (${response.status}): ${text.slice(0, 300)}`);
  }

  const body = (await response.json()) as { data?: ExpoTicket[] };
  return body.data ?? [];
}

export interface DeviceRow {
  id: string;
  profile_id: string;
  expo_push_token: string;
}

export interface NotificationRow {
  id: string;
  recipient_id: string;
  title: string;
  body: string;
  severity: string;
  category: string;
  data: Record<string, unknown> | null;
  reference_type: string | null;
  reference_id: string | null;
}

/**
 * Delivers already-created notifications to the recipients' active devices.
 * Called by the notification worker after the database fan-out.
 */
export async function deliverNotifications(
  client: SupabaseClient,
  notifications: NotificationRow[]
): Promise<{ sent: number; failed: number; deactivated: number }> {
  if (notifications.length === 0) return { sent: 0, failed: 0, deactivated: 0 };

  const recipientIds = Array.from(new Set(notifications.map((n) => n.recipient_id)));

  const { data: devices, error } = await client
    .from("device_tokens")
    .select("id, profile_id, expo_push_token")
    .in("profile_id", recipientIds)
    .eq("is_active", true);

  if (error) throw new Error(`Could not load device tokens: ${error.message}`);

  const deviceRows = (devices ?? []) as DeviceRow[];
  if (deviceRows.length === 0) return { sent: 0, failed: 0, deactivated: 0 };

  const byProfile = new Map<string, DeviceRow[]>();
  for (const device of deviceRows) {
    const list = byProfile.get(device.profile_id) ?? [];
    list.push(device);
    byProfile.set(device.profile_id, list);
  }

  const jobs: Array<{ notification: NotificationRow; device: DeviceRow; message: ExpoPushMessage }> = [];

  for (const notification of notifications) {
    const devicesForRecipient = byProfile.get(notification.recipient_id) ?? [];
    for (const device of devicesForRecipient) {
      jobs.push({
        notification,
        device,
        message: {
          to: device.expo_push_token,
          title: notification.title,
          body: notification.body,
          data: {
            ...(notification.data ?? {}),
            notification_id: notification.id,
            category: notification.category,
            severity: notification.severity,
            reference_type: notification.reference_type,
            reference_id: notification.reference_id,
          },
          sound: notification.severity === "critical" || notification.severity === "warning" ? "default" : null,
          priority: notification.severity === "critical" ? "high" : "default",
          channelId: notification.severity === "critical" ? "critical" : "default",
        },
      });
    }
  }

  let sent = 0;
  let failed = 0;
  let deactivated = 0;

  for (let offset = 0; offset < jobs.length; offset += BATCH_SIZE) {
    const chunk = jobs.slice(offset, offset + BATCH_SIZE);

    let tickets: ExpoTicket[] = [];
    try {
      tickets = await sendExpoBatch(chunk.map((job) => job.message));
    } catch (error) {
      // Transport failure: record an attempt for each job so retries are visible.
      for (const job of chunk) {
        failed += 1;
        await safeRecordDelivery(client, {
          notification_id: job.notification.id,
          device_token_id: job.device.id,
          success: false,
          error_code: "expo_unreachable",
          error_message: error instanceof Error ? error.message : "Expo request failed",
        });
      }
      continue;
    }

    for (let index = 0; index < chunk.length; index += 1) {
      const job = chunk[index]!;
      const ticket = tickets[index];

      if (ticket?.status === "ok") {
        sent += 1;
        await safeRecordDelivery(client, {
          notification_id: job.notification.id,
          device_token_id: job.device.id,
          success: true,
          provider_message_id: ticket.id,
        });
      } else {
        failed += 1;
        const errorCode = ticket?.details?.error ?? "unknown_error";
        if (errorCode === "DeviceNotRegistered") deactivated += 1;

        await safeRecordDelivery(client, {
          notification_id: job.notification.id,
          device_token_id: job.device.id,
          success: false,
          error_code: errorCode,
          error_message: ticket?.message ?? "Expo rejected the message",
        });
      }
    }
  }

  return { sent, failed, deactivated };
}

async function safeRecordDelivery(
  client: SupabaseClient,
  input: {
    notification_id: string;
    device_token_id: string;
    success: boolean;
    provider_message_id?: string;
    error_code?: string;
    error_message?: string;
  }
): Promise<void> {
  try {
    await rpc(client, "record_push_delivery", {
      p_notification_id: input.notification_id,
      p_device_token_id: input.device_token_id,
      p_success: input.success,
      p_provider_message_id: input.provider_message_id ?? null,
      p_error_code: input.error_code ?? null,
      p_error_message: input.error_message ?? null,
    });
  } catch (error) {
    // Delivery bookkeeping must never break the worker loop.
    console.error("[notifications] could not record delivery", {
      notification_id: input.notification_id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Full worker pass: fan out pending events, then push to devices.
 * Runs with the service role (cron / edge function / admin trigger).
 */
export async function runNotificationWorker(client: SupabaseClient, limit = 25): Promise<DeliverySummary> {
  const summary: DeliverySummary = {
    processed_events: 0,
    notifications_created: 0,
    push_sent: 0,
    push_failed: 0,
    tokens_deactivated: 0,
  };

  // Capture which events are pending so we can deliver exactly what was created.
  const { data: pending } = await client
    .from("notification_events")
    .select("id")
    .in("status", ["pending", "failed"])
    .lte("scheduled_for", new Date().toISOString())
    .lt("attempts", 5)
    .order("scheduled_for", { ascending: true })
    .limit(limit);

  const pendingIds = (pending ?? []).map((row) => row.id as string);

  if (pendingIds.length > 0) {
    const result = await rpc<{ processed: number; failed: number }>(client, "process_pending_notifications", {
      p_limit: limit,
    });
    summary.processed_events = result?.processed ?? 0;

    const { data: created } = await client
      .from("notifications")
      .select("id, recipient_id, title, body, severity, category, data, reference_type, reference_id")
      .in("event_id", pendingIds);

    const rows = (created ?? []) as NotificationRow[];
    summary.notifications_created = rows.length;

    const delivery = await deliverNotifications(client, rows);
    summary.push_sent = delivery.sent;
    summary.push_failed = delivery.failed;
    summary.tokens_deactivated = delivery.deactivated;
  }

  return summary;
}
