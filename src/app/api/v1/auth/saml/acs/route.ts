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
import { getClientIp, getUserAgent } from "@/server/http/request-context";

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

  const formData = await request.formData().catch(() => null);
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
      ipAddress: getClientIp(request),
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
