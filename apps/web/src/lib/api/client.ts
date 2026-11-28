/**
 * Browser-side API client.
 *
 * Every call goes to our own `/api/v1` routes (never straight to Postgres and
 * never with a service-role key), so the session cookie, RLS and business rules
 * all apply. Responses use the envelope defined in `lib/api/responses.ts`.
 */

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(message: string, status: number, code = "internal_error", details?: unknown, requestId?: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

interface ErrorEnvelope {
  error: { code: string; message: string; details?: unknown; request_id?: string };
}

function isErrorEnvelope(value: unknown): value is ErrorEnvelope {
  return typeof value === "object" && value !== null && "error" in value;
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  idempotencyKey?: string;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";

  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  const response = await fetch(`/api/v1${path}`, {
    method,
    headers,
    credentials: "same-origin",
    cache: "no-store",
    signal: options.signal,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  const payload: unknown = isJson ? await response.json().catch(() => null) : null;

  if (!response.ok) {
    if (isErrorEnvelope(payload)) {
      throw new ApiClientError(
        payload.error.message,
        response.status,
        payload.error.code,
        payload.error.details,
        payload.error.request_id
      );
    }
    throw new ApiClientError(
      response.status === 401 ? "Your session has expired. Please sign in again." : "Something went wrong. Please try again.",
      response.status
    );
  }

  return payload as T;
}

/** Trigger a browser download for a binary report. */
export async function downloadReport(params: Record<string, string>): Promise<void> {
  const search = new URLSearchParams(params).toString();
  const response = await fetch(`/api/v1/reports?${search}`, { credentials: "same-origin" });

  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    if (isErrorEnvelope(payload)) {
      throw new ApiClientError(payload.error.message, response.status, payload.error.code);
    }
    throw new ApiClientError("The report could not be generated", response.status);
  }

  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") ?? "";
  const filename = /filename="?([^"]+)"?/.exec(disposition)?.[1] ?? "sensei-report";

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
