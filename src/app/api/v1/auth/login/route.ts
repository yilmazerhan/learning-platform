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
  CaptchaRequiredError,
} from "@/modules/auth/local";
import { captchaRequiredFor } from "@/modules/auth/captcha";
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
    captchaId: z.string().uuid().optional(),
    captchaAnswer: z.string().trim().max(16).optional(),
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
      captcha: {
        id: parsed.data.captchaId,
        answer: parsed.data.captchaAnswer,
      },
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
    if (err instanceof CaptchaRequiredError) {
      return jsonError(401, "CAPTCHA_REQUIRED", err.message, [
        { field: "captcha", message: "required" },
      ]);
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
      // From the third failure on the next attempt needs a CAPTCHA; say so now so the form can show it.
      const needsCaptcha = await captchaRequiredFor(parsed.data.identifier);
      return jsonError(
        401,
        "UNAUTHENTICATED",
        new InvalidCredentialsError().message,
        needsCaptcha ? [{ field: "captcha", message: "required" }] : undefined,
      );
    }
    throw err;
  }
}
