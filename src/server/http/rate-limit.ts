/**
 * In-process sliding-window rate limiting for the non-auth classes
 * (mutation/read/export) — API.md §4. The auth class is durable
 * (PostgreSQL-backed, via LoginAttempt) because it must survive a
 * process restart and be shared across replicas; see
 * modules/auth/local/login.ts.
 */
import type { NextResponse } from "next/server";
import { prisma } from "@/server/db";
import { securityLogger } from "@/server/logger";
import { jsonError } from "./envelope";

const windows = new Map<string, number[]>();

/** Returns true when the request is allowed; false when the caller has hit the limit. */
export function checkRateLimit(
  key: string,
  max: number,
  windowMs: number,
): boolean {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = (windows.get(key) ?? []).filter((t) => t > cutoff);

  if (timestamps.length >= max) {
    windows.set(key, timestamps);
    return false;
  }

  timestamps.push(now);
  windows.set(key, timestamps);
  return true;
}

/** SAML sign-ins per address and window, as a multiple of the password-login limit (a whole office signs in behind one address). */
export const SAML_LIMIT_FACTOR = 10;

export interface DbRateLimitResult {
  allowed: boolean;
  /** Seconds until the oldest counted request leaves the window; 0 when allowed. */
  retryAfterSeconds: number;
}

/**
 * Durable sliding-window limit (PostgreSQL), for the unauthenticated
 * password flows. The event is written first and counted after, so
 * concurrent requests can't all read the same stale count: a request that
 * sees more than `max` rows (its own included) is refused and its own row
 * removed again, which means a refused caller never extends its own block.
 */
export async function checkDbRateLimit(
  bucket: string,
  key: string,
  max: number,
  windowMs: number,
): Promise<DbRateLimitResult> {
  const windowStart = new Date(Date.now() - windowMs);
  const event = await prisma.rateLimitEvent.create({
    data: { bucket, key },
    select: { id: true },
  });
  const [count, oldest] = await Promise.all([
    prisma.rateLimitEvent.count({
      where: { bucket, key, createdAt: { gte: windowStart } },
    }),
    prisma.rateLimitEvent.findFirst({
      where: { bucket, key, createdAt: { gte: windowStart } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    }),
  ]);
  if (count <= max) {
    // Housekeeping: old rows are useless; sweep them now and then.
    if (Math.random() < 0.02) {
      await prisma.rateLimitEvent
        .deleteMany({
          where: { createdAt: { lt: new Date(Date.now() - 86_400_000) } },
        })
        .catch(() => undefined);
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }
  await prisma.rateLimitEvent
    .delete({ where: { id: event.id } })
    .catch(() => undefined);
  const retryMs = oldest
    ? oldest.createdAt.getTime() + windowMs - Date.now()
    : windowMs;
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
  };
}

/** The 429 every limited endpoint answers with, carrying the standard `Retry-After` header. */
export async function rateLimitedResponse(
  retryAfterSeconds: number,
  message = "Too many attempts. Try again later.",
): Promise<NextResponse> {
  securityLogger.warn(
    { event: "RATE_LIMITED", retryAfterSeconds },
    "Request refused by a rate limit",
  );
  const response = await jsonError(429, "RATE_LIMITED", message);
  response.headers.set("Retry-After", String(Math.max(1, retryAfterSeconds)));
  return response;
}
