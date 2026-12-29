import { describe, expect, it } from "vitest";
import {
  readAssertionMeta,
  usesWeakSignatureAlgorithm,
} from "@/modules/auth/saml/signature-check";

describe("usesWeakSignatureAlgorithm", () => {
  it("flags rsa-sha1", () => {
    const xml =
      '<Signature><SignedInfo><SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/></SignedInfo></Signature>';
    expect(usesWeakSignatureAlgorithm(xml)).toBe(true);
  });

  it("flags dsa-sha1", () => {
    const xml =
      '<Signature><SignedInfo><SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#dsa-sha1"/></SignedInfo></Signature>';
    expect(usesWeakSignatureAlgorithm(xml)).toBe(true);
  });

  it("does not flag rsa-sha256", () => {
    const xml =
      '<Signature><SignedInfo><SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/></SignedInfo></Signature>';
    expect(usesWeakSignatureAlgorithm(xml)).toBe(false);
  });
});

const NS =
  'xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"';

function response(assertion: string): string {
  return `<samlp:Response ${NS} ID="_r">${assertion}</samlp:Response>`;
}

describe("readAssertionMeta", () => {
  it("reads the Assertion ID and the Conditions NotOnOrAfter", () => {
    const xml = response(
      '<saml:Assertion ID="_abc123" Version="2.0"><saml:Subject><saml:SubjectConfirmationData NotOnOrAfter="2020-01-01T00:00:00.000Z"/></saml:Subject><saml:Conditions NotOnOrAfter="2026-01-01T00:00:00.000Z"/></saml:Assertion>',
    );
    const meta = readAssertionMeta(xml);
    expect(meta?.id).toBe("_abc123");
    expect(meta?.notOnOrAfter?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("returns a null expiry when Conditions has none or an unparseable one", () => {
    expect(
      readAssertionMeta(response('<saml:Assertion ID="_a"/>'))?.notOnOrAfter,
    ).toBeNull();
    expect(
      readAssertionMeta(
        response(
          '<saml:Assertion ID="_a"><saml:Conditions NotOnOrAfter="nope"/></saml:Assertion>',
        ),
      )?.notOnOrAfter,
    ).toBeNull();
  });

  it("returns null when the Assertion has no ID", () => {
    expect(
      readAssertionMeta(response('<saml:Assertion Version="2.0"/>')),
    ).toBeNull();
  });

  it("rejects an XML comment (an attacker could use it to change the replay key)", () => {
    expect(
      readAssertionMeta(
        response('<saml:Assertion I<!-- x -->D="_a" ID="_a"/>'),
      ),
    ).toBeNull();
    expect(
      readAssertionMeta(
        response('<saml:Assertion ID="_a"><!-- x --></saml:Assertion>'),
      ),
    ).toBeNull();
  });

  it("rejects more than one Assertion element", () => {
    expect(
      readAssertionMeta(
        response('<saml:Assertion ID="_a"/><saml:Assertion ID="_b"/>'),
      ),
    ).toBeNull();
  });

  it("rejects a document that is not well-formed", () => {
    expect(readAssertionMeta("<samlp:Response><saml:Assertion")).toBeNull();
  });
});
