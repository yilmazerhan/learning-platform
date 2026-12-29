/**
 * node-saml (via xml-crypto) cryptographically verifies the assertion's
 * signature but trusts whatever algorithm the document itself declares.
 * AUTHENTICATION.md §3 requires SHA-256 or stronger, so we additionally
 * veto SHA-1 ourselves once the signature has already been proven valid
 * — this only narrows what a validly-signed assertion is allowed to use,
 * it never widens trust.
 */
import { DOMParser } from "@xmldom/xmldom";

const WEAK_SIGNATURE_PATTERN =
  /<(?:[a-zA-Z0-9]+:)?SignatureMethod\b[^>]*Algorithm="[^"]*#(?:rsa-sha1|dsa-sha1)"/i;

export function usesWeakSignatureAlgorithm(assertionXml: string): boolean {
  return WEAK_SIGNATURE_PATTERN.test(assertionXml);
}

export interface AssertionMeta {
  id: string;
  notOnOrAfter: Date | null;
}

const SAML_ASSERTION_NS = "urn:oasis:names:tc:SAML:2.0:assertion";
const COMMENT_NODE = 8;

function containsComment(node: Node): boolean {
  if (node.nodeType === COMMENT_NODE) return true;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (containsComment(child)) return true;
  }
  return false;
}

/**
 * Reads the assertion ID (the replay key) and its expiry from the parsed
 * response, not with a regex over the raw text: an XML comment or a second
 * Assertion element must not be able to make the replay key differ from the
 * one the signature covers. Returns null for anything ambiguous — not
 * well-formed, any comment node, anything but exactly one Assertion, or no ID.
 */
export function readAssertionMeta(responseXml: string): AssertionMeta | null {
  let malformed = false;
  const doc = new DOMParser({
    errorHandler: {
      warning: () => undefined,
      error: () => {
        malformed = true;
      },
      fatalError: () => {
        malformed = true;
      },
    },
  }).parseFromString(responseXml, "text/xml");
  if (malformed || !doc.documentElement) return null;
  if (containsComment(doc)) return null;

  const assertions = doc.getElementsByTagNameNS(SAML_ASSERTION_NS, "Assertion");
  if (assertions.length !== 1) return null;
  const assertion = assertions[0];

  const id = assertion.getAttribute("ID");
  if (!id) return null;

  let notOnOrAfter: Date | null = null;
  const conditions = assertion.getElementsByTagNameNS(
    SAML_ASSERTION_NS,
    "Conditions",
  );
  for (let i = 0; i < conditions.length; i++) {
    // Only the assertion's own Conditions, not one nested somewhere else.
    if (conditions[i].parentNode !== assertion) continue;
    const raw = conditions[i].getAttribute("NotOnOrAfter");
    const date = raw ? new Date(raw) : null;
    notOnOrAfter = date && !Number.isNaN(date.getTime()) ? date : null;
  }
  return { id, notOnOrAfter };
}
