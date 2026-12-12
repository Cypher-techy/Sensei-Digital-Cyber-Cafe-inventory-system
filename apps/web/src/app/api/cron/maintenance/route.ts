/**
 * GET|POST /api/cron/maintenance
 *
 * The once-a-day safety net. It does three things:
 *   1. expires abandoned held/pending sales and releases their stock reservations,
 *   2. drains anything still sitting in the notification outbox (retries, events that
 *      were scheduled, quiet-hour releases, alerts produced by a crash),
 *   3. queues the owner's daily summary for the day that just ended.
 *
 * Real-time alerts deliberately do NOT wait for this job: sale, payment, refund and
 * cancellation handlers dispatch inline (see `lib/notifications/dispatch.ts`). That
 * keeps alerts immediate on a free hosting tier where cron may only run once a day.
 *
 * Authentication: Vercel sends `Authorization: Bearer $CRON_SECRET`. Any staff member
 * may trigger a *delivery* run by hand (useful after fixing push configuration), but
 * only the owner may force the expiry sweep to run for an arbitrary day.
 */
import { apiSuccess, handleApiError } from "@/lib/api/responses";
import { createServiceRoleClient, rpc } from "@/lib/supabase/server";
import { runNotificationWorker } from "@/lib/notifications/expo";
import { getSession } from "@/lib/auth/session";
import { sweepExpiredSales } from "@/lib/maintenance";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function authorise(request: Request): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7) : null;
  const querySecret = new URL(request.url).searchParams.get("secret");

  if (secret && (bearer === secret || querySecret === secret)) return true;

  // An owner may also run it by hand after a configuration change.
  const session = await getSession();
  return session.isActive && session.role === "owner";
}

async function run(request: Request) {
  if (!(await authorise(request))) {
    return Response.json(
      { error: { code: "unauthorized", message: "A valid cron secret or owner session is required." } },
      { status: 401 }
    );
  }

  const client = createServiceRoleClient();
  const url = new URL(request.url);
  const withSummary = url.searchParams.get("summary") !== "false";

  // Same sweep the request path uses, but forced: the daily run is authoritative.
  const expired = await sweepExpiredSales("cron", { force: true });

  // Queue the daily summary before draining, so today's digest goes out in this pass.
  let summaryEventId: string | null = null;
  if (withSummary) {
    try {
      summaryEventId = await rpc<string>(client, "enqueue_daily_summary");
    } catch (error) {
      // A duplicate summary for the same day is expected on a manual re-run; the
      // dedupe key rejects it and that is not an error worth failing the job over.
      console.info("[cron:maintenance] daily summary skipped", {
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const notifications = await runNotificationWorker(client, 50);

  return apiSuccess({
    expired_sales: expired,
    daily_summary_queued: Boolean(summaryEventId),
    notifications,
    ran_at: new Date().toISOString(),
  });
}

export async function GET(request: Request) {
  try {
    return await run(request);
  } catch (error) {
    return handleApiError(error, "cron-maintenance");
  }
}

export async function POST(request: Request) {
  return GET(request);
}
