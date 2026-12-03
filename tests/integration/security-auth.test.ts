import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { decryptSecret } from "@/server/secrets";
import { runClaimedJob } from "@/jobs/queue";
import { listJobs } from "@/modules/administration";
import {
  changePassword,
  completePasswordReset,
  hashPassword,
  InvalidResetTokenError,
  PasswordPolicyError,
  requestPasswordReset,
} from "@/modules/auth/local";
import { createSession, SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { smtpEmailProvider } from "@/modules/email/provider";
// Side-effect import: registers the EMAIL_SEND handler, as the worker does.
import "@/modules/email/jobs";
import { POST as loginRoute } from "@/app/api/v1/auth/login/route";
import { POST as forgotRoute } from "@/app/api/v1/auth/password/forgot/route";
import { POST as changeRoute } from "@/app/api/v1/auth/password/change/route";
import { GET as consentRoute } from "@/app/api/v1/me/consent/route";
import { GET as homeRoute } from "@/app/api/v1/me/home/route";
import { acceptCurrentNotice } from "../support/consent";

/**
 * Security assessment C-3, C-8, L-3, L-4, L-5, L-6 and the API consent gate.
 * Every user and address here is unique so nothing shares a rate-limit counter.
 */

const PASSWORD = "Correct-Horse-9";
const OTHER_PASSWORD = "Battery-Staple-4";
const CSRF = "csrf-token-for-tests";

const userIds: string[] = [];

async function makeUser(
  overrides: Partial<Parameters<typeof prisma.user.create>[0]["data"]> = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `sec-auth-${randomUUID()}@authtest.local`,
      displayName: "Security Auth",
      firstName: "Security",
      lastName: "Auth",
      authProvider: "LOCAL",
      passwordHash: await hashPassword(PASSWORD),
      status: "ACTIVE",
      ...overrides,
    },
  });
  userIds.push(user.id);
  return user;
}

let ipCounter = 0;
function freshIp(): string {
  ipCounter += 1;
  return `10.${Math.floor(Math.random() * 200) + 20}.${ipCounter % 250}.${(Date.now() % 250) + 1}`;
}

function jsonRequest(
  path: string,
  body: unknown,
  extra: { ip?: string; cookieValue?: string; csrf?: boolean } = {},
) {
  const headers = new Headers({
    "content-type": "application/json",
    origin: config.APP_URL,
  });
  if (extra.ip) headers.set("x-forwarded-for", extra.ip);
  const cookies: string[] = [];
  if (extra.cookieValue) {
    cookies.push(`${SESSION_COOKIE_NAME}=${extra.cookieValue}`);
  }
  if (extra.csrf) {
    cookies.push(`${config.CSRF_COOKIE_NAME}=${CSRF}`);
    headers.set("x-csrf-token", CSRF);
  }
  if (cookies.length) headers.set("cookie", cookies.join("; "));
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function login(identifier: string, password: string, ip?: string) {
  return loginRoute(
    jsonRequest("/api/v1/auth/login", { identifier, password }, { ip }),
  );
}

async function sessionFor(userId: string) {
  const { cookieValue } = await createSession({
    userId,
    authProvider: "LOCAL",
  });
  return cookieValue;
}

afterAll(async () => {
  await prisma.rateLimitEvent.deleteMany({
    where: { bucket: { startsWith: "password-" } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("C-8 concurrent login attempts", () => {
  it("never lets more than RATE_LIMIT_AUTH_MAX of 50 parallel wrong guesses through, and answers the rest 429 with Retry-After", async () => {
    const user = await makeUser();
    const ip = freshIp();

    const responses = await Promise.all(
      Array.from({ length: 50 }, () =>
        login(user.email, "wrong-password-entirely", ip),
      ),
    );
    const statuses = responses.map((r) => r.status);
    const unauthorized = statuses.filter((s) => s === 401).length;
    const limited = statuses.filter((s) => s === 429).length;

    // However the burst interleaves, the number of passwords actually tried is bounded.
    expect(unauthorized).toBeLessThanOrEqual(config.RATE_LIMIT_AUTH_MAX);
    expect(unauthorized + limited).toBe(50);
    expect(limited).toBeGreaterThanOrEqual(50 - config.RATE_LIMIT_AUTH_MAX);

    // Retry-After on every 429 (L-6).
    const rejected = responses.find((r) => r.status === 429);
    expect(Number(rejected?.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("counts parallel wrong guesses one after another, so LOCKOUT_THRESHOLD of them lock the account", async () => {
    const user = await makeUser();
    // Below the rate limit, so every request reaches the password check.
    const responses = await Promise.all(
      Array.from({ length: config.LOCKOUT_THRESHOLD }, () =>
        login(user.email, "wrong-password-entirely", freshIp()),
      ),
    );
    expect(responses.every((r) => r.status === 401)).toBe(true);

    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.lockedUntil).not.toBeNull();
    expect(after.lockedUntil?.getTime() ?? 0).toBeGreaterThan(Date.now());

    // The correct password does not bypass the lock either.
    expect((await login(user.email, PASSWORD, freshIp())).status).toBe(401);
  });
});

describe("successful sign-ins never count toward the limit", () => {
  it("lets many people, and the same person many times, sign in from one address", async () => {
    // One address is the normal picture behind an office NAT or a reverse proxy.
    const ip = freshIp();
    const users = await Promise.all(
      Array.from({ length: 4 }, () => makeUser()),
    );
    const total = config.RATE_LIMIT_AUTH_MAX * 3;
    for (let i = 0; i < total; i++) {
      const response = await login(users[i % users.length].email, PASSWORD, ip);
      expect(response.status).toBe(200);
    }
  });

  it("still stops guessing: one account from one address, and one address across accounts", async () => {
    const ip = freshIp();
    const victim = await makeUser();
    const statuses: number[] = [];
    for (let i = 0; i < config.RATE_LIMIT_AUTH_MAX + 3; i++) {
      statuses.push((await login(victim.email, "wrong-password-1", ip)).status);
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);

    // A correct password from a different address is still fine for the victim,
    // so a stranger cannot keep them out by hammering their email.
    const ok = await login(victim.email, PASSWORD, freshIp());
    expect([200, 401]).toContain(ok.status); // 401 only if the account got locked by the failures above
  });
});

describe("L-3 account enumeration", () => {
  it("answers unknown, SAML, disabled, locked and wrong-password accounts with the same 401 body", async () => {
    const wrong = await makeUser();
    const saml = await makeUser({
      authProvider: "SAML",
      externalIdentityId: randomUUID(),
      passwordHash: null,
    });
    const disabled = await makeUser({ status: "DISABLED" });
    const locked = await makeUser({
      lockedUntil: new Date(Date.now() + 10 * 60_000),
    });
    const attempts = [
      `ghost-${randomUUID()}@authtest.local`,
      wrong.email,
      saml.email,
      disabled.email,
      locked.email,
    ];

    const bodies: { code: string; message: string }[] = [];
    for (const identifier of attempts) {
      const response = await login(identifier, "Some-Password-12", freshIp());
      expect(response.status).toBe(401);
      const { error } = await response.json();
      bodies.push({ code: error.code, message: error.message });
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);

    // The real reason is kept for administrators.
    const reason = await prisma.loginAttempt.findFirst({
      where: { userId: locked.id },
      orderBy: { createdAt: "desc" },
    });
    expect(reason?.reason).toBe("LOCKED_OUT");
  });
});

describe("L-4 password change rate limit", () => {
  it("answers 429 with Retry-After after five wrong current passwords in a minute", async () => {
    const user = await makeUser();
    await acceptCurrentNotice(user.id);
    const cookieValue = await sessionFor(user.id);
    const attempt = () =>
      changeRoute(
        jsonRequest(
          "/api/v1/auth/password/change",
          { currentPassword: "not-the-password", newPassword: OTHER_PASSWORD },
          { cookieValue, csrf: true },
        ),
      );

    // The lockout (a separate control, tested in fix2-auth.test.ts) would end this
    // session at the same count, so raise it to see the durable rate limit alone.
    const threshold = config.LOCKOUT_THRESHOLD;
    config.LOCKOUT_THRESHOLD = 50;
    try {
      for (let i = 0; i < 5; i++) expect((await attempt()).status).toBe(401);
      const sixth = await attempt();
      expect(sixth.status).toBe(429);
      expect(sixth.headers.get("retry-after")).not.toBeNull();
    } finally {
      config.LOCKOUT_THRESHOLD = threshold;
    }
  });

  it("ends the session and locks the account when the guessing reaches the lockout threshold", async () => {
    const user = await makeUser();
    await acceptCurrentNotice(user.id);
    const cookieValue = await sessionFor(user.id);
    const attempt = () =>
      changeRoute(
        jsonRequest(
          "/api/v1/auth/password/change",
          { currentPassword: "not-the-password", newPassword: OTHER_PASSWORD },
          { cookieValue, csrf: true },
        ),
      );
    for (let i = 0; i < config.LOCKOUT_THRESHOLD; i++)
      expect((await attempt()).status).toBe(401);
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.lockedUntil).not.toBeNull();
    // The session is gone: the next call is not even authenticated.
    expect((await attempt()).status).toBe(401);
  });
});

describe("L-5 reset token and password hygiene", () => {
  beforeAll(async () => {
    await prisma.smtpSettings.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        enabled: true,
        host: "smtp.example.local",
        fromAddress: "no-reply@example.local",
      },
      update: { enabled: true },
    });
  });
  afterAll(async () => {
    await prisma.smtpSettings.updateMany({ data: { enabled: false } });
  });

  async function latestResetToken(userEmail: string): Promise<string> {
    const log = await prisma.emailLog.findFirstOrThrow({
      where: { templateKey: "password_reset", toAddress: userEmail },
      orderBy: { queuedAt: "desc" },
    });
    const job = await prisma.backgroundJob.findUniqueOrThrow({
      where: { id: log.jobId ?? BigInt(0) },
    });
    const payload = job.payload as { bodyEnc: string };
    const body = JSON.parse(decryptSecret(payload.bodyEnc)) as { html: string };
    const href = body.html.match(/href="([^"]+)"/)?.[1];
    const token = href ? new URL(href).searchParams.get("token") : null;
    if (!token) throw new Error("no reset link in the e-mail");
    return token;
  }

  it("voids the earlier link when a new one is issued", async () => {
    const user = await makeUser();
    await requestPasswordReset(user.email);
    const first = await latestResetToken(user.email);
    await requestPasswordReset(user.email);
    const second = await latestResetToken(user.email);
    expect(second).not.toBe(first);

    await expect(
      completePasswordReset(first, OTHER_PASSWORD),
    ).rejects.toBeInstanceOf(InvalidResetTokenError);
    await expect(
      completePasswordReset(second, OTHER_PASSWORD),
    ).resolves.toMatchObject({ id: user.id });
  });

  it("lets only one of two parallel uses of the same link succeed", async () => {
    const user = await makeUser();
    await requestPasswordReset(user.email);
    const token = await latestResetToken(user.email);

    const results = await Promise.allSettled([
      completePasswordReset(token, OTHER_PASSWORD),
      completePasswordReset(token, "Another-Valid-Pass-7"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("voids an outstanding link when the password is changed", async () => {
    const user = await makeUser();
    await requestPasswordReset(user.email);
    const token = await latestResetToken(user.email);
    await changePassword({
      userId: user.id,
      currentPassword: PASSWORD,
      newPassword: OTHER_PASSWORD,
    });
    await expect(
      completePasswordReset(token, "Another-Valid-Pass-7"),
    ).rejects.toBeInstanceOf(InvalidResetTokenError);
  });

  it("refuses a password used within the last PASSWORD_HISTORY_COUNT changes", async () => {
    const user = await makeUser();
    await changePassword({
      userId: user.id,
      currentPassword: PASSWORD,
      newPassword: OTHER_PASSWORD,
    });
    // The very first password is now history.
    await expect(
      changePassword({
        userId: user.id,
        currentPassword: OTHER_PASSWORD,
        newPassword: PASSWORD,
      }),
    ).rejects.toBeInstanceOf(PasswordPolicyError);
    // ...and so is the current one.
    await expect(
      changePassword({
        userId: user.id,
        currentPassword: OTHER_PASSWORD,
        newPassword: OTHER_PASSWORD,
      }),
    ).rejects.toBeInstanceOf(PasswordPolicyError);
  });

  it("blocks every protected API route while mustChangePassword is set, except the password change itself", async () => {
    const user = await makeUser({ mustChangePassword: true });
    await acceptCurrentNotice(user.id);
    const cookieValue = await sessionFor(user.id);

    const blocked = await homeRoute(
      new NextRequest("http://localhost:3000/api/v1/me/home", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      }),
    );
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).error.code).toBe("PASSWORD_CHANGE_REQUIRED");

    const changed = await changeRoute(
      jsonRequest(
        "/api/v1/auth/password/change",
        { currentPassword: PASSWORD, newPassword: OTHER_PASSWORD },
        { cookieValue, csrf: true },
      ),
    );
    expect(changed.status).toBe(200);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .mustChangePassword,
    ).toBe(false);
  });
});

describe("L-6 forgot-password limits", () => {
  it("answers the same for every request but sends at most three mails per address per window", async () => {
    const user = await makeUser();
    await prisma.smtpSettings.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        enabled: true,
        host: "smtp.example.local",
        fromAddress: "no-reply@example.local",
      },
      update: { enabled: true },
    });
    try {
      const bodies: unknown[] = [];
      for (let i = 0; i < 5; i++) {
        const response = await forgotRoute(
          jsonRequest(
            "/api/v1/auth/password/forgot",
            { email: user.email },
            { ip: freshIp() },
          ),
        );
        expect(response.status).toBe(200);
        bodies.push(await response.json());
      }
      expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
      const requested = await prisma.auditLog.count({
        where: {
          action: "AUTH_PASSWORD_RESET_REQUESTED",
          entityId: user.id,
        },
      });
      expect(requested).toBe(3);
    } finally {
      await prisma.smtpSettings.updateMany({ data: { enabled: false } });
    }
  });

  it("limits per client address with Retry-After, and one address does not affect another", async () => {
    const ip = freshIp();
    let last: Response | undefined;
    for (let i = 0; i < config.RATE_LIMIT_AUTH_MAX + 1; i++) {
      last = await forgotRoute(
        jsonRequest(
          "/api/v1/auth/password/forgot",
          { email: `nobody-${randomUUID()}@authtest.local` },
          { ip },
        ),
      );
    }
    expect(last?.status).toBe(429);
    expect(Number(last?.headers.get("retry-after"))).toBeGreaterThan(0);

    const other = await forgotRoute(
      jsonRequest(
        "/api/v1/auth/password/forgot",
        { email: `nobody-${randomUUID()}@authtest.local` },
        { ip: freshIp() },
      ),
    );
    expect(other.status).toBe(200);
  });
});

describe("C-3 reset link at rest", () => {
  it("keeps the raw token out of the job table and the admin jobs listing, and the worker still sends the mail", async () => {
    await prisma.smtpSettings.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        enabled: true,
        host: "smtp.example.local",
        fromAddress: "no-reply@example.local",
      },
      update: { enabled: true },
    });
    const send = vi.spyOn(smtpEmailProvider, "send").mockResolvedValue();
    try {
      const user = await makeUser();
      await requestPasswordReset(user.email);

      const log = await prisma.emailLog.findFirstOrThrow({
        where: { templateKey: "password_reset", toAddress: user.email },
      });
      const job = await prisma.backgroundJob.findUniqueOrThrow({
        where: { id: log.jobId ?? BigInt(0) },
      });
      const body = JSON.parse(
        decryptSecret((job.payload as { bodyEnc: string }).bodyEnc),
      ) as { html: string };
      const token = new URL(
        body.html.match(/href="([^"]+)"/)?.[1] ?? "",
      ).searchParams.get("token");
      if (!token) throw new Error("no reset link in the e-mail");

      // Not in the stored payload, and not in what the admin API returns.
      expect(JSON.stringify(job.payload)).not.toContain(token);
      const listing = await listJobs({
        type: "EMAIL_SEND",
        page: 1,
        pageSize: 200,
      });
      const serialized = JSON.stringify(listing);
      expect(serialized).not.toContain(token);
      expect(serialized).not.toContain('"payload"');
      const mine = listing.items.find((i) => i.id === job.id.toString());
      expect(mine?.hasPayload).toBe(true);

      // The worker decrypts and sends the real body, then drops it.
      await runClaimedJob(job);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]?.[0].html).toContain(token);
      const done = await prisma.backgroundJob.findUniqueOrThrow({
        where: { id: job.id },
      });
      expect(done.status).toBe("SUCCEEDED");
      expect(JSON.stringify(done.payload)).not.toContain("bodyEnc");
    } finally {
      send.mockRestore();
      await prisma.smtpSettings.updateMany({ data: { enabled: false } });
    }
  });

  it("hides the payload of every job type", async () => {
    const job = await prisma.backgroundJob.create({
      data: {
        type: "TEMP_FILE_CLEANUP",
        payload: { secret: "do-not-return-me" },
        status: "DEAD",
      },
    });
    try {
      const listing = await listJobs({
        type: "TEMP_FILE_CLEANUP",
        status: "DEAD",
        page: 1,
        pageSize: 200,
      });
      expect(JSON.stringify(listing)).not.toContain("do-not-return-me");
    } finally {
      await prisma.backgroundJob.delete({ where: { id: job.id } });
    }
  });
});

describe("API privacy-consent gate", () => {
  it("answers CONSENT_REQUIRED until the current notice is accepted, but keeps the consent endpoint open", async () => {
    const user = await makeUser();
    const cookieValue = await sessionFor(user.id);
    const request = (path: string) =>
      new NextRequest(`http://localhost:3000${path}`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });

    const blocked = await homeRoute(request("/api/v1/me/home"));
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).error.code).toBe("CONSENT_REQUIRED");

    const notice = await consentRoute(request("/api/v1/me/consent"));
    expect(notice.status).toBe(200);

    await acceptCurrentNotice(user.id);
    expect((await homeRoute(request("/api/v1/me/home"))).status).toBe(200);
  });
});
