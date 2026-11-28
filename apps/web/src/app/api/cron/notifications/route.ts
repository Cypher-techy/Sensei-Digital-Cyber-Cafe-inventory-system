/**
 * GET|POST /api/cron/notifications
 *
 * Notification worker: fans out pending outbox events and delivers Expo pushes.
 * Intended to be called by Vercel Cron every minute (or on demand by the owner).
 * Protected by CRON_SECRET so it cannot be triggered publicly.
 */
import { apiSuccess, handleApiError } from "@/lib/api/responses";
import { createServiceRoleClient } from "@/lib/supabase/server";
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

  // An owner may also trigger delivery manually (e.g. after fixing a config).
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
  const summary = await runNotificationWorker(client, 50);

  return apiSuccess({ summary, ran_at: new Date().toISOString() });
}

export async function GET(request: Request) {
  try {
    return await run(request);
  } catch (error) {
    return handleApiError(error, "cron-notifications");
  }
}

export async function POST(request: Request) {
  return GET(request);
}
