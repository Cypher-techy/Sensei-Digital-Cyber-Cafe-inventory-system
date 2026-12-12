/**
 * Uniform API envelope, error translation and request-scoped logging.
 * Route handlers never leak database internals or secrets to the client.
 */
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthError } from "@/lib/auth/session";

export interface ApiSuccess<T> {
  data: T;
}

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    request_id: string;
  };
}

export function apiSuccess<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(data, {
    status: 200,
    ...init,
    headers: { "Cache-Control": "no-store", ...(init?.headers ?? {}) },
  });
}

export function apiCreated<T>(data: T): NextResponse {
  return NextResponse.json(data, { status: 201, headers: { "Cache-Control": "no-store" } });
}

export function apiError(
  status: number,
  code: string,
  message: string,
  details?: unknown,
  requestId: string = crypto.randomUUID()
): NextResponse<ErrorBody> {
  return NextResponse.json(
    { error: { code, message, details, request_id: requestId } },
    { status, headers: { "Cache-Control": "no-store" } }
  );
}

/** Maps PostgreSQL / PostgREST errors raised by the trusted functions. */
function translateDatabaseError(error: Error): { status: number; code: string; message: string } {
  const message = error.message ?? "";
  const code = (error as Error & { code?: string }).code ?? "";

  // Deployment unfinished, not the caller's fault: PostgREST cannot find the schema
  // cache entry for a table (PGRST205) or Postgres says the relation does not exist
  // (42P01). The old fallthrough answered 500 "Something went wrong", which looked like
  // a bug in the app rather than "run the migrations".
  if (code === "PGRST205" || code === "42P01" || code === "PGRST106") {
    return {
      status: 503,
      code: "database_not_ready",
      message:
        "Signed in, but the application database could not be read. The migrations may not have been applied to this project yet.",
    };
  }

  if (/insufficient privilege|not permitted|only the .* may|cannot be performed/i.test(message)) {
    return { status: 403, code: "forbidden", message };
  }

  if (/Authentication required|JWT|unauthenticated/i.test(message)) {
    return { status: 401, code: "unauthenticated", message: "You must sign in to continue." };
  }

  if (
    /Insufficient stock|does not cover|exceeds|must be|cannot|requires|Invalid|already|no data|not found|expired/i.test(
      message
    ) ||
    code === "23514" ||
    code === "23505" ||
    code === "22001"
  ) {
    return { status: 422, code: "validation_failed", message };
  }

  if (code === "P0002" || /not found/i.test(message)) {
    return { status: 404, code: "not_found", message };
  }

  if (code === "42501") {
    return { status: 403, code: "forbidden", message: "Your role does not permit this action." };
  }

  return { status: 500, code: "internal_error", message: "Something went wrong. Please try again." };
}

export function handleApiError(error: unknown, context: string): NextResponse {
  const requestId = crypto.randomUUID();

  if (error instanceof AuthError) {
    return apiError(error.status, error.code, error.message, undefined, requestId);
  }

  if (error instanceof ZodError) {
    const first = error.issues[0];
    return apiError(
      422,
      "validation_failed",
      first?.message ?? "Some fields need attention.",
      error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      requestId
    );
  }

  if (error instanceof Error) {
    const translated = translateDatabaseError(error);

    if (translated.status >= 500) {
      // Server faults are logged with context; the client only sees a generic message.
      console.error(`[api:${context}]`, {
        request_id: requestId,
        message: error.message,
        code: (error as Error & { code?: string }).code,
        stack: process.env.NODE_ENV === "production" ? undefined : error.stack,
      });
      return apiError(translated.status, translated.code, translated.message, undefined, requestId);
    }

    return apiError(translated.status, translated.code, translated.message, undefined, requestId);
  }

  console.error(`[api:${context}] unknown error`, error);
  return apiError(500, "internal_error", "Something went wrong. Please try again.", undefined, requestId);
}

/** Parses a JSON body, failing with a 400 rather than throwing a syntax error. */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AuthError(400, "invalid_json", "The request body must be valid JSON.");
  }
}

export function parsePagination(searchParams: URLSearchParams): { page: number; pageSize: number; from: number; to: number } {
  const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(searchParams.get("page_size") ?? "20", 10) || 20));
  return { page, pageSize, from: (page - 1) * pageSize, to: page * pageSize - 1 };
}

export function paginated<T>(data: T[], page: number, pageSize: number, total: number) {
  return {
    data,
    pagination: {
      page,
      page_size: pageSize,
      total,
      total_pages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}
