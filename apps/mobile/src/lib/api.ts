/**
 * Mobile API client.
 *
 * Reuses the shared `@sensei/api-client` so the phone hits exactly the same
 * trusted `/api/v1` endpoints as the web POS — no parallel business logic, no
 * direct database access, no service-role key on the device.
 */
import { createApiClient, ApiClientError } from "@sensei/api-client";
import { config } from "@/lib/config";
import { clearSession, getValidAccessToken } from "@/lib/session-store";

let onUnauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorizedHandler = handler;
}

export const api = createApiClient({
  baseUrl: config.apiUrl,
  getAccessToken: () => getValidAccessToken(),
  onUnauthorized: async () => {
    await clearSession();
    onUnauthorizedHandler?.();
  },
});

export { ApiClientError };

/** Human-friendly message for any thrown error from the API layer. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) {
    if (/network request failed|failed to fetch|timeout/i.test(error.message)) {
      return "Cannot reach the Sensei server. Check your internet connection and try again.";
    }
    return error.message;
  }
  return "Something went wrong. Please try again.";
}

/** True when a failure means "the money is not confirmed yet", not "failed". */
export function isTransient(error: unknown): boolean {
  return error instanceof ApiClientError ? error.status >= 500 : true;
}
