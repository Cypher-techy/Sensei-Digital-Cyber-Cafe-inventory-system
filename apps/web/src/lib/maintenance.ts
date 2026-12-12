/**
 * Opportunistic maintenance.
 *
 * Vercel's free (Hobby) plan allows a cron job only once per day, so the schedule can
 * no longer be what releases the stock reserved by an abandoned M-Pesa prompt. This
 * module runs the sweep from the requests that already happen in the shop, at most
 * once every few minutes, so an expired sale frees its stock within one POS action
 * rather than "before tomorrow".
 *
 * Rules:
 *   * never blocks or fails the caller — a maintenance problem is not a sale problem,
 *   * at most one sweep per interval per server instance, so it cannot become a load
 *     amplifier on a busy till,
 *   * remembers a recent failure and backs off instead of retrying on every request,
 *   * the daily cron job is still the authoritative sweep and needs no coordination
 *     with this one: `expire_stale_sales()` is idempotent.
 */
import { createServiceRoleClient, rpc } from "@/lib/supabase/server";
import { getServerEnv } from "@/lib/env";

/** Minimum gap between opportunistic sweeps. Held sales live 30 min, so this is ample. */
const SWEEP_INTERVAL_MS = 10 * 60_000;

/** After a failure, wait longer before trying again (the DB may be down). */
const FAILURE_BACKOFF_MS = 30 * 60_000;

interface SweepState {
  lastAttemptAt: number;
  lastSuccessAt: number | null;
  consecutiveFailures: number;
}

const state: SweepState = {
  lastAttemptAt: 0,
  lastSuccessAt: null,
  consecutiveFailures: 0,
};

/**
 * Runs `expire_stale_sales()` if the interval has elapsed.
 *
 * Returns the number of expired sales, `0` when skipped or when nothing had expired,
 * and `null` when the sweep could not run. It never throws: the caller is usually a
 * sale that must not fail because maintenance did.
 *
 * Pass `{ force: true }` for the scheduled run, which must not be skipped.
 */
export async function sweepExpiredSales(
  trigger: string,
  options: { force?: boolean } = {}
): Promise<number | null> {
  const now = Date.now();
  const backoff = state.consecutiveFailures > 0 ? FAILURE_BACKOFF_MS : SWEEP_INTERVAL_MS;

  if (!options.force && state.lastAttemptAt !== 0 && now - state.lastAttemptAt < backoff) {
    return 0;
  }

  // Claim the slot before awaiting, so concurrent requests do not all sweep.
  state.lastAttemptAt = now;

  if (!getServerEnv().supabaseServiceRoleKey) return null;

  try {
    const expired = Number(await rpc<number>(createServiceRoleClient(), "expire_stale_sales")) || 0;

    state.consecutiveFailures = 0;
    state.lastSuccessAt = Date.now();

    if (expired > 0) {
      console.info("[maintenance] expired stale sales", { trigger, count: expired });
    }

    return expired;
  } catch (error) {
    state.consecutiveFailures += 1;
    console.warn("[maintenance] expiry sweep failed; backing off", {
      trigger,
      failures: state.consecutiveFailures,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** Read-only view for the setup/health screen. Never triggers work. */
export function maintenanceStatus(): {
  last_attempt_at: string | null;
  last_success_at: string | null;
  consecutive_failures: number;
  interval_ms: number;
} {
  return {
    last_attempt_at: state.lastAttemptAt ? new Date(state.lastAttemptAt).toISOString() : null,
    last_success_at: state.lastSuccessAt ? new Date(state.lastSuccessAt).toISOString() : null,
    consecutive_failures: state.consecutiveFailures,
    interval_ms: state.consecutiveFailures > 0 ? FAILURE_BACKOFF_MS : SWEEP_INTERVAL_MS,
  };
}
