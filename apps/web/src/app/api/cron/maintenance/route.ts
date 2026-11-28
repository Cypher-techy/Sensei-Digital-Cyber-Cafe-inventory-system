/**
 * GET /api/cron/maintenance
 *
 * Scheduled housekeeping: expire abandoned held/pending sales (releasing stock
 * reservations) and process the notification outbox. Safe to run repeatedly.
 */
import { apiSuccess, handleApiError } from "@/lib/api/responses";
import { createServiceRoleClient, rpc } from "@/lib/supabase/server";
import { runNotificationWorker } from "@/lib/notifications/expo";
import { getSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function authorise(request: Request): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7) : null;
  const querySecret = new URL(request.url).searchParams.get("secret");

  if (secret && (bearer === secret || querySecret === secret)) return true;

  const session = await getSession();
  return session.isActive && session.role === "owner";
}

async function run(request: Request) {
  if (!(await authorise(request))) {
    return Response.json({ error: { code: "unauthorized", message: "Not authorised." } }, { status: 401 });
  }

  const client = createServiceRoleClient();

  const expired = await rpc<number>(client, "expire_stale_sales");
  const notifications = await runNotificationWorker(client, 50);

  return apiSuccess({
    expired_sales: expired ?? 0,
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
