import { NextResponse, type NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth/session";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { ApiError } from "@/lib/errors";
import { InvalidDateInputError } from "@/lib/dates";

export { ApiError };

export async function requireApiUser(permission?: string): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) throw new ApiError(401, "Authentication required", "unauthorized");
  if (permission && !hasPermission(user, permission)) {
    throw new ApiError(403, "You do not have permission to perform this action", "forbidden");
  }
  return user;
}

/**
 * Lightweight CSRF defence for cookie-authenticated mutations: require a
 * same-origin Origin header when one is supplied by the browser.
 */
function assertSameOrigin(req: NextRequest) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("host");
  const appUrl = process.env.APP_URL;
  const allowed = new Set<string>();
  if (host) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  if (appUrl) allowed.add(new URL(appUrl).origin);
  if (!allowed.has(origin)) {
    throw new ApiError(403, "Cross-origin request blocked", "csrf");
  }
}

type Handler<C = unknown> = (req: NextRequest, ctx: C) => Promise<NextResponse> | NextResponse;

/** Wrap a route handler with consistent error, CSRF and audit-safe responses. */
export function withApi<C = unknown>(handler: Handler<C>) {
  return async (req: NextRequest, ctx: C) => {
    try {
      assertSameOrigin(req);
      return await handler(req, ctx);
    } catch (error) {
      if (error instanceof ApiError) {
        return NextResponse.json(
          { error: error.message, code: error.code, details: error.details },
          { status: error.status },
        );
      }
      if (error instanceof InvalidDateInputError) {
        return NextResponse.json({ error: "Invalid date", code: "invalid_date" }, { status: 400 });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === "P2002") {
          return NextResponse.json(
            { error: "A record with these unique values already exists.", code: "duplicate" },
            { status: 409 },
          );
        }
        if (error.code === "P2025") {
          return NextResponse.json({ error: "Record not found.", code: "not_found" }, { status: 404 });
        }
        if (error.code === "P2003") {
          return NextResponse.json(
            { error: "This record is referenced by other records and cannot be changed.", code: "constraint" },
            { status: 409 },
          );
        }
      }
      console.error("[api] unhandled error", error);
      const message =
        process.env.NODE_ENV === "production"
          ? "Unable to complete the request. Please try again."
          : error instanceof Error
            ? error.message
            : "Unknown error";
      return NextResponse.json({ error: message, code: "internal" }, { status: 500 });
    }
  };
}

export async function readJson<T = unknown>(req: NextRequest): Promise<T> {
  const maxBytes = 1024 * 1024;
  const contentLength = req.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength) || !Number.isSafeInteger(Number(contentLength))) {
      throw new ApiError(400, "Invalid request body size", "invalid_body");
    }
    if (Number(contentLength) > maxBytes) {
      throw new ApiError(413, "JSON request bodies are limited to 1 MB", "body_too_large");
    }
  }

  if (!req.body) throw new ApiError(400, "Invalid JSON body", "invalid_json");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ApiError(413, "JSON request bodies are limited to 1 MB", "body_too_large");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new ApiError(400, "JSON body must be an object", "invalid_json");
    }
    return parsed as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "Invalid JSON body", "invalid_json");
  } finally {
    reader.releaseLock();
  }
}

/** Build a URL query object into a plain record for filter parsing. */
export function searchParams(req: NextRequest): Record<string, string> {
  const result: Record<string, string> = {};
  req.nextUrl.searchParams.forEach((value, key) => {
    if (value !== "") result[key] = value;
  });
  return result;
}

export function intParam(value: string | null | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}
