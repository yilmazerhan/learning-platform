import { NextRequest, NextResponse } from "next/server";
import { isMethodUsable } from "@/modules/auth/methods";
import { config } from "@/server/config";
import { jsonError } from "@/server/http/envelope";
import {
  checkDbRateLimit,
  rateLimitedResponse,
  SAML_LIMIT_FACTOR,
} from "@/server/http/rate-limit";
import { getClientIp } from "@/server/http/request-context";
import { safeRedirectPath } from "@/server/http/safe-redirect";
import {
  buildLoginRedirectUrl,
  SAML_BINDING_COOKIE,
  samlBindingCookieAttributes,
} from "@/modules/auth/saml";

export async function GET(request: NextRequest) {
  if (!(await isMethodUsable("SAML"))) {
    return jsonError(404, "NOT_FOUND", "SAML sign-in is not enabled.");
  }

  // Each start of a sign-in writes a row; bound what one address may start.
  const ipAddress = getClientIp(request);
  if (ipAddress) {
    const limit = await checkDbRateLimit(
      "saml-login-ip",
      ipAddress,
      config.RATE_LIMIT_AUTH_MAX * SAML_LIMIT_FACTOR,
      config.RATE_LIMIT_AUTH_WINDOW_MINUTES * 60_000,
    );
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  }

  const redirectPath = safeRedirectPath(
    request.nextUrl.searchParams.get("redirect"),
    config.APP_URL,
  );

  const { url, requestId } = await buildLoginRedirectUrl(redirectPath);
  const response = NextResponse.redirect(url);
  // Binds the sign-in to this browser: the ACS only accepts a response whose
  // request id equals this cookie (login CSRF protection).
  response.cookies.set(SAML_BINDING_COOKIE, requestId, {
    ...samlBindingCookieAttributes,
    maxAge: 10 * 60,
  });
  return response;
}
