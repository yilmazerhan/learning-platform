// @vitest-environment node
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  hashPassword,
  InvalidCredentialsError,
  login,
} from "@/modules/auth/local";
import { POST as forgotRoute } from "@/app/api/v1/auth/password/forgot/route";

/** PT-6 (response time tells accounts apart) and INF-9 (unknown-account sign-ins are not audited). */

const PASSWORD = "Correct-Horse-9";
const FLOOR_MS = 300;
const userIds: string[] = [];
const originalFloor = config.AUTH_MIN_FAILURE_MS;
let ipCounter = 0;

function freshIp(): string {
  ipCounter += 1;
  return `10.${Math.floor(Math.random() * 200) + 20}.${ipCounter % 250}.${(Date.now() % 250) + 1}`;
}

async function makeUser() {
  const user = await prisma.user.create({
    data: {
      email: `fix3-${randomUUID()}@authtest.local`,
      displayName: "Fix3",
      firstName: "Fix3",
      lastName: "Auth",
      authProvider: "LOCAL",
      passwordHash: await hashPassword(PASSWORD),
      status: "ACTIVE",
    },
  });
  userIds.push(user.id);
  return user;
}

async function timed<T>(work: () => Promise<T>): Promise<number> {
  const start = Date.now();
  await work().catch(() => undefined);
  return Date.now() - start;
}

function forgot(email: string) {
  return forgotRoute(
    new NextRequest("http://localhost:3000/api/v1/auth/password/forgot", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: config.APP_URL,
        "x-forwarded-for": freshIp(),
      },
      body: JSON.stringify({ email }),
    }),
  );
}

beforeAll(() => {
  config.AUTH_MIN_FAILURE_MS = FLOOR_MS;
});
afterEach(() => {
  config.AUTH_MIN_FAILURE_MS = FLOOR_MS;
});
afterAll(async () => {
  config.AUTH_MIN_FAILURE_MS = originalFloor;
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("INF-9: a sign-in with an unknown identifier is audited", () => {
  it("records an address-shaped identifier as typed, with the client address", async () => {
    const attempted = `nobody-${randomUUID()}@authtest.local`;
    const ip = freshIp();
    await expect(
      login({
        identifier: attempted,
        password: "whatever-1234",
        ipAddress: ip,
      }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
    const rows = await prisma.auditLog.findMany({
      where: { action: "AUTH_LOGIN_FAILED", ipAddress: ip },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].actorId).toBeNull();
    expect(rows[0].metadata).toMatchObject({
      reason: "UNKNOWN_ACCOUNT",
      attempted,
    });
  });

  it("keeps only a fingerprint of anything else, since it may be a password typed into the wrong box", async () => {
    const typed = `Summer-${randomUUID().slice(0, 8)}-Pass9`;
    const ip = freshIp();
    await expect(
      login({ identifier: typed, password: "x", ipAddress: ip }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { action: "AUTH_LOGIN_FAILED", ipAddress: ip },
    });
    expect(JSON.stringify(row.metadata)).not.toContain(typed);
    expect(row.actorEmail).toBeNull();
    expect(row.metadata).toMatchObject({
      reason: "UNKNOWN_ACCOUNT",
      attemptedLength: typed.length,
    });
    expect(
      (row.metadata as { attemptedFingerprint: string }).attemptedFingerprint,
    ).toMatch(/^[0-9a-f]{16}$/);
  });

  it("does not write a row for a request the rate limit refuses", async () => {
    const ip = freshIp();
    const before = config.RATE_LIMIT_AUTH_MAX;
    config.RATE_LIMIT_AUTH_MAX = 1;
    try {
      // Per-address limit is five times the per-account one.
      for (let i = 0; i < 8; i++)
        await login({
          identifier: `ghost-${i}-${randomUUID()}@authtest.local`,
          password: "x",
          ipAddress: ip,
        }).catch(() => undefined);
    } finally {
      config.RATE_LIMIT_AUTH_MAX = before;
    }
    const audited = await prisma.auditLog.count({
      where: { action: "AUTH_LOGIN_FAILED", ipAddress: ip },
    });
    const attempts = await prisma.loginAttempt.count({
      where: { ipAddress: ip },
    });
    // Whatever the limiter refused left neither an attempt row nor an audit row.
    expect(audited).toBe(attempts);
    expect(audited).toBe(5);
  });
});

describe("PT-6: failures cost the same time", () => {
  it("an unknown account, a wrong password and a refused account all wait for the floor", async () => {
    const known = await makeUser();
    const disabled = await makeUser();
    await prisma.user.update({
      where: { id: disabled.id },
      data: { status: "DISABLED" },
    });
    const durations = await Promise.all([
      timed(() =>
        login({
          identifier: `nobody-${randomUUID()}@authtest.local`,
          password: PASSWORD,
          ipAddress: freshIp(),
        }),
      ),
      timed(() =>
        login({
          identifier: known.email,
          password: "Wrong-Horse-9",
          ipAddress: freshIp(),
        }),
      ),
      timed(() =>
        login({
          identifier: disabled.email,
          password: PASSWORD,
          ipAddress: freshIp(),
        }),
      ),
    ]);
    for (const ms of durations)
      expect(ms).toBeGreaterThanOrEqual(FLOOR_MS - 10);
  });

  it("a correct password is not slowed down", async () => {
    const known = await makeUser();
    config.AUTH_MIN_FAILURE_MS = 5_000;
    const ms = await timed(() =>
      login({
        identifier: known.email,
        password: PASSWORD,
        ipAddress: freshIp(),
      }),
    );
    expect(ms).toBeLessThan(2_500);
  });

  it("forgot-password answers an existing and an unknown address alike, both after the floor", async () => {
    const known = await makeUser();
    const [a, b] = await Promise.all([
      (async () => {
        const start = Date.now();
        const response = await forgot(known.email);
        return { ms: Date.now() - start, body: await response.json() };
      })(),
      (async () => {
        const start = Date.now();
        const response = await forgot(`nobody-${randomUUID()}@authtest.local`);
        return { ms: Date.now() - start, body: await response.json() };
      })(),
    ]);
    expect(a.body).toEqual(b.body);
    expect(a.ms).toBeGreaterThanOrEqual(FLOOR_MS - 10);
    expect(b.ms).toBeGreaterThanOrEqual(FLOOR_MS - 10);
  });
});
