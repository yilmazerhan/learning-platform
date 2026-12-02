import { NextRequest } from "next/server";
import { z } from "zod";
import { config } from "@/server/config";
import { jsonError, jsonSuccess } from "@/server/http/envelope";
import {
  verifyCsrf,
  generateCsrfToken,
  csrfCookieAttributes,
} from "@/server/http/csrf";
import { rateLimitedResponse } from "@/server/http/rate-limit";
import { getClientIp, getUserAgent } from "@/server/http/request-context";
import {
  login,
  AuthMethodDisabledError,
  LoginUnavailableError,
  InvalidCredentialsError,
  AccountLockedError,
  ProviderMismatchError,
  RateLimitedError,
} from "@/modules/auth/local";
import {
  createSession,
  SESSION_COOKIE_NAME,
  sessionCookieAttributes,
} from "@/modules/auth/session";

const bodySchema = z
  .object({
    identifier: z
      .string()
      .trim()
      .min(1)
      .max(320)
      // A NUL byte (or any control character) is never part of an e-mail or username; the database rejects it.
      .regex(/^[^\u0000-\u001f\u007f]*$/),
    password: z.string().min(1).max(1024),
  })
  .strict();

export async function POST(request: NextRequest) {
  if (!verifyCsrf(request, { requireToken: false })) {
    return jsonError(403, "CSRF_FAILED", "Request could not be verified.");
  }

  const raw = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(
      422,
      "VALIDATION_FAILED",
      "Some fields need attention.",
      parsed.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    );
  }

  const ipAddress = getClientIp(request);
  const userAgent = getUserAgent(request);

  try {
    const { user, method } = await login({
      identifier: parsed.data.identifier,
      password: parsed.data.password,
      ipAddress,
      userAgent,
    });
    const { cookieValue } = await createSession({
      userId: user.id,
      authProvider: method,
      ipAddress,
      userAgent,
    });

    const response = jsonSuccess({
      id: user.id,
      email: user.email,
      displayName: user.displayName,
    });
    response.cookies.set(SESSION_COOKIE_NAME, cookieValue, {
      ...sessionCookieAttributes,
      maxAge: config.SESSION_ABSOLUTE_TIMEOUT_MINUTES * 60,
    });
    response.cookies.set(
      config.CSRF_COOKIE_NAME,
      generateCsrfToken(),
      csrfCookieAttributes,
    );
    return response;
  } catch (err) {
    if (err instanceof RateLimitedError) {
      return rateLimitedResponse(config.RATE_LIMIT_AUTH_WINDOW_MINUTES * 60);
    }
    if (err instanceof LoginUnavailableError) {
      return jsonError(503, "LOGIN_UNAVAILABLE", err.message);
    }
    // Wrong password, unknown account, locked, disabled, wrong provider or
    // switched-off method all look the same from outside; the real reason
    // is in the login attempt row and the audit log.
    if (
      err instanceof InvalidCredentialsError ||
      err instanceof AccountLockedError ||
      err instanceof AuthMethodDisabledError ||
      err instanceof ProviderMismatchError
    ) {
      return jsonError(
        401,
        "UNAUTHENTICATED",
        new InvalidCredentialsError().message,
      );
    }
    throw err;
  }
}
