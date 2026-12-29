// @vitest-environment node
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { POST as acs } from "@/app/api/v1/auth/saml/acs/route";
import { GET as samlLogin } from "@/app/api/v1/auth/saml/login/route";
import { SAML_LIMIT_FACTOR } from "@/server/http/rate-limit";

/** The two open SAML endpoints are bounded per client address, and the ACS refuses an oversized body. */

const freshIp = () =>
  `10.${Math.floor(Math.random() * 200) + 20}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;

function acsRequest(
  ip: string,
  body = "SAMLResponse=x&RelayState=y",
  extra = {},
) {
  return new NextRequest("http://localhost:3000/api/v1/auth/saml/acs", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-forwarded-for": ip,
      ...extra,
    },
    body,
  });
}
const location = (r: Response) => r.headers.get("location") ?? "";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("SAML endpoints", () => {
  it("the ACS stops processing after the per-address limit, without touching the signature check", async () => {
    const ip = freshIp();
    const before = config.RATE_LIMIT_AUTH_MAX;
    config.RATE_LIMIT_AUTH_MAX = 1;
    try {
      const limit = SAML_LIMIT_FACTOR; // 1 * factor
      for (let i = 0; i < limit; i++) {
        expect(location(await acs(acsRequest(ip)))).toMatch(
          /saml_(rejected|invalid)/,
        );
      }
      const refused = await acs(acsRequest(ip));
      expect(location(refused)).toContain("error=saml_rejected");
      expect(
        await prisma.rateLimitEvent.count({
          where: { bucket: "saml-acs-ip", key: ip },
        }),
      ).toBe(limit);
    } finally {
      config.RATE_LIMIT_AUTH_MAX = before;
    }
  });

  it("the ACS refuses a body that declares more than 1 MB", async () => {
    const response = await acs(
      acsRequest(freshIp(), "SAMLResponse=x&RelayState=y", {
        "content-length": String(2 * 1024 * 1024),
      }),
    );
    expect(location(response)).toContain("error=saml_invalid");
  });

  it("starting a sign-in is limited per address too", async () => {
    const ip = freshIp();
    const before = config.RATE_LIMIT_AUTH_MAX;
    config.RATE_LIMIT_AUTH_MAX = 1;
    try {
      let last: Response | undefined;
      for (let i = 0; i <= SAML_LIMIT_FACTOR; i++) {
        last = await samlLogin(
          new NextRequest(
            `http://localhost:3000/api/v1/auth/saml/login?r=${randomUUID()}`,
            { headers: { "x-forwarded-for": ip } },
          ),
        );
      }
      expect(last?.status).toBe(429);
      expect(last?.headers.get("retry-after")).toBeTruthy();
    } finally {
      config.RATE_LIMIT_AUTH_MAX = before;
    }
  });
});
