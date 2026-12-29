/**
 * Binds a SAML sign-in to the browser that started it (login CSRF). The
 * login route sets an HttpOnly cookie holding the AuthnRequest id; the ACS
 * only accepts a response whose InResponseTo (carried in the signed
 * RelayState) equals that cookie. An attacker can hand a victim their own
 * valid RelayState + response, but cannot plant the matching cookie.
 *
 * The ACS is reached by a cross-site form POST from the IdP, and SameSite=Lax
 * cookies are not sent on those, so over HTTPS the cookie is SameSite=None
 * (Secure) and scoped to the ACS path only. Without Secure (plain-HTTP dev)
 * browsers refuse None, so it falls back to Lax.
 */
import { timingSafeEqual } from "node:crypto";
import { config } from "@/server/config";

export const SAML_BINDING_COOKIE = "saml_rid";

export const samlBindingCookieAttributes = {
  httpOnly: true,
  secure: config.COOKIE_SECURE,
  sameSite: config.COOKIE_SECURE ? ("none" as const) : ("lax" as const),
  path: "/api/v1/auth/saml/acs",
};

export function bindingMatches(
  cookieValue: string | null | undefined,
  requestId: string,
): boolean {
  if (!cookieValue) return false;
  const a = Buffer.from(cookieValue);
  const b = Buffer.from(requestId);
  return a.length === b.length && timingSafeEqual(a, b);
}
