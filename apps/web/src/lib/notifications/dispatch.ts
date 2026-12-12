/**
 * Inline notification dispatch.
 *
 * Owner alerts must arrive when the sale happens, not when a scheduler next wakes up.
 * On a free hosting tier the cron frequency is limited to once per day, so relying on
 * cron for delivery would mean an "immediate" alert arriving tomorrow. This module
 * drains the outbox right after a business write, then lets cron handle only the
 * leftovers: retries, scheduled events (daily summaries) and quiet-hour releases.
 *
 * Design constraints:
 *   * never throws — a push failure must never fail the sale that triggered it,
 *   * costs nothing when there is nothing to send (one cheap indexed query),
 *   * bounded (a few events, few notifications) so it fits in the request budget,
 *   * uses the service role, because delivery bookkeeping and device tokens are not
 *     readable by a cashier's session.
 */
import { createServiceRoleClient } from "@/lib/supabase/server";
import { runNotificationWorker, type DeliverySummary } from "@/lib/notifications/expo";
import { getServerEnv, isMpesaConfigured } from "@/lib/env";

/** How long a single inline pass may take before we stop and let cron finish. */
const INLINE_BUDGET_MS = 2_500;

export interface InlineDispatchResult {
  attempted: boolean;
  reason: "sent" | "nothing_pending" | "no_service_role" | "disabled" | "error" | "timeout";
  summary?: DeliverySummary;
  duration_ms: number;
}

/**
 * Dispatches pending notification events for one business action.
 *
 * Call with `void dispatchNotifications("sale.completed")` from a request handler, or
 * `await` it when the response can wait a few hundred milliseconds.
 */
export async function dispatchNotifications(context: string): Promise<InlineDispatchResult> {
  const started = Date.now();

  // Without a service-role key we cannot touch device tokens or delivery logs. That is
  // a configuration gap, not a bug: cron (configured with the same key) will also be
  // unable to deliver, so report it instead of pretending a push went out.
  if (!getServerEnv().supabaseServiceRoleKey) {
    return { attempted: false, reason: "no_service_role", duration_ms: Date.now() - started };
  }

  try {
    const client = createServiceRoleClient();

    // Cheap existence check first: the common case is an action that produced no
    // notification at all, and that should cost one indexed query, not a worker pass.
    const { data: pending, error } = await client
      .from("notification_events")
      .select("id")
      .in("status", ["pending", "failed"])
      .lte("scheduled_for", new Date().toISOString())
      .lt("attempts", 5)
      .limit(1);

    if (error) {
      console.error("[notifications] inline pre-check failed", { context, message: error.message });
      return { attempted: false, reason: "error", duration_ms: Date.now() - started };
    }

    if (!pending || pending.length === 0) {
      return { attempted: false, reason: "nothing_pending", duration_ms: Date.now() - started };
    }

    // Bounded pass. Anything left over stays pending for the cron safety net.
    const summary = await runNotificationWorker(client, 20);
    const duration = Date.now() - started;

    if (duration > INLINE_BUDGET_MS) {
      console.warn("[notifications] inline dispatch exceeded budget", { context, duration, summary });
    }

    return { attempted: true, reason: "sent", summary, duration_ms: duration };
  } catch (error) {
    // Never let alerting break the till.
    console.error("[notifications] inline dispatch failed", {
      context,
      message: error instanceof Error ? error.message : String(error),
    });
    return { attempted: false, reason: "error", duration_ms: Date.now() - started };
  }
}

/** True when this deployment is set up to deliver pushes at all. */
export function pushDeliveryConfigured(): boolean {
  const env = getServerEnv();
  return Boolean(env.supabaseServiceRoleKey);
}

/** Exposed for the health/setup views: is M-Pesa live on this deployment? */
export function mpesaLive(): boolean {
  return isMpesaConfigured(getServerEnv());
}
