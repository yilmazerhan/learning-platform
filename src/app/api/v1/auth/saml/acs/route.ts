import { NextRequest, NextResponse } from "next/server";
import { isMethodUsable } from "@/modules/auth/methods";
import { config } from "@/server/config";
import {
  SESSION_COOKIE_NAME,
  sessionCookieAttributes,
} from "@/modules/auth/session";
import { safeRedirectPath } from "@/server/http/safe-redirect";
import {
  processSamlAcs,
  SAML_BINDING_COOKIE,
  samlBindingCookieAttributes,
  SamlDisabledError,
  SamlRejectedError,
} from "@/modules/auth/saml";
import { checkDbRateLimit, SAML_LIMIT_FACTOR } from "@/server/http/rate-limit";
import { getClientIp, getUserAgent } from "@/server/http/request-context";
import {
  BodyTooLargeError,
  readBoundedUrlEncodedForm,
} from "@/server/http/bounded-body";

/** A real SAMLResponse is a few tens of KB; anything past this is not one. */
const MAX_BODY_BYTES = 1024 * 1024;

/**
 * No CSRF check here by design — the browser arrives via a same-origin
 * form POST submitted by the IdP, not by us, so there is no Origin header
 * to check against. Protection is the validation chain in
 * modules/auth/saml/acs.ts instead (signature, issuer, audience,
 * timestamps, InResponseTo, replay).
 */
export async function POST(request: NextRequest) {
  if (!(await isMethodUsable("SAML"))) {
    return NextResponse.redirect(
      new URL("/login?error=saml_disabled", config.APP_URL),
    );
  }

  // Checking a signature is the expensive part and the endpoint is open to anyone: bound what one address may send.
  const ipAddress = getClientIp(request);
  if (ipAddress) {
    const limit = await checkDbRateLimit(
      "saml-acs-ip",
      ipAddress,
      config.RATE_LIMIT_AUTH_MAX * SAML_LIMIT_FACTOR,
      config.RATE_LIMIT_AUTH_WINDOW_MINUTES * 60_000,
    );
    if (!limit.allowed) {
      return NextResponse.redirect(
        new URL("/login?error=saml_rejected", config.APP_URL),
      );
    }
  }
  // A declared Content-Length is checked up front to reject an obviously
  // oversized request before reading anything, but it is client-supplied
  // and can be missing or wrong (e.g. chunked transfer-encoding), so the
  // real limit is the byte-counted stream read below, not this header.
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return NextResponse.redirect(
      new URL("/login?error=saml_invalid", config.APP_URL),
    );
  }

  let formData: URLSearchParams | null;
  try {
    formData = await readBoundedUrlEncodedForm(request, MAX_BODY_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLargeError) {
      return NextResponse.redirect(
        new URL("/login?error=saml_invalid", config.APP_URL),
      );
    }
    formData = null;
  }
  const samlResponse = formData?.get("SAMLResponse");
  const relayState = formData?.get("RelayState");

  if (typeof samlResponse !== "string" || typeof relayState !== "string") {
    return NextResponse.redirect(
      new URL("/login?error=saml_invalid", config.APP_URL),
    );
  }

  try {
    const result = await processSamlAcs({
      samlResponse,
      relayState,
      browserBinding: request.cookies.get(SAML_BINDING_COOKIE)?.value,
      ipAddress,
      userAgent: getUserAgent(request),
    });

    const response = NextResponse.redirect(
      new URL(
        safeRedirectPath(result.redirectPath, config.APP_URL),
        config.APP_URL,
      ),
    );
    response.cookies.set(SAML_BINDING_COOKIE, "", {
      ...samlBindingCookieAttributes,
      maxAge: 0,
    });
    response.cookies.set(SESSION_COOKIE_NAME, result.cookieValue, {
      ...sessionCookieAttributes,
      maxAge: config.SESSION_ABSOLUTE_TIMEOUT_MINUTES * 60,
    });
    return response;
  } catch (err) {
    if (err instanceof SamlRejectedError || err instanceof SamlDisabledError) {
      const rejected = NextResponse.redirect(
        new URL("/login?error=saml_rejected", config.APP_URL),
      );
      rejected.cookies.set(SAML_BINDING_COOKIE, "", {
        ...samlBindingCookieAttributes,
        maxAge: 0,
      });
      return rejected;
    }
    throw err;
  }
}
