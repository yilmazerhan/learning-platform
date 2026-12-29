// @vitest-environment node
import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  hashPassword,
  login,
  CaptchaRequiredError,
  InvalidCredentialsError,
} from "@/modules/auth/local";
import { cleanupCaptchas, createCaptcha } from "@/modules/auth/captcha";

/** A CAPTCHA is required from the third consecutive failed sign-in of one account name. */

const PASSWORD = "Correct-Horse-9";
const userIds: string[] = [];
let ipCounter = 0;
const ip = () =>
  `10.${150 + (++ipCounter % 90)}.${Math.floor(Math.random() * 250)}.${(Date.now() % 250) + 1}`;

async function makeUser() {
  const user = await prisma.user.create({
    data: {
      email: `cap-${randomUUID()}@authtest.local`,
      displayName: "Cap",
      firstName: "Cap",
      lastName: "Tcha",
      authProvider: "LOCAL",
      passwordHash: await hashPassword(PASSWORD),
      status: "ACTIVE",
    },
  });
  userIds.push(user.id);
  return user;
}

/** Reads the answer back the way only the server can: by trying every hash is infeasible, so tests seed a row with a known answer. */
async function knownChallenge(answer: string) {
  const id = randomUUID();
  await prisma.loginCaptcha.create({
    data: {
      id,
      answerHash: createHmac("sha256", config.SESSION_SECRET)
        .update(`login-captcha:${id}:${answer}`)
        .digest("hex"),
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  return id;
}

const before = config.AUTH_MIN_FAILURE_MS;
const beforeLimit = config.RATE_LIMIT_AUTH_MAX;
const beforeCaptcha = config.LOGIN_CAPTCHA_AFTER_FAILURES;
beforeAll(() => {
  config.AUTH_MIN_FAILURE_MS = 0;
  config.RATE_LIMIT_AUTH_MAX = 50;
  config.LOGIN_CAPTCHA_AFTER_FAILURES = 3;
});
afterAll(async () => {
  config.AUTH_MIN_FAILURE_MS = before;
  config.RATE_LIMIT_AUTH_MAX = beforeLimit;
  config.LOGIN_CAPTCHA_AFTER_FAILURES = beforeCaptcha;
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("login CAPTCHA", () => {
  it("draws a PNG and stores no plain answer", async () => {
    const challenge = await createCaptcha();
    expect(challenge.image).toMatch(/^data:image\/png;base64,.{200,}/);
    const row = await prisma.loginCaptcha.findUniqueOrThrow({
      where: { id: challenge.id },
    });
    expect(row.answerHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is not asked for during the first three attempts", async () => {
    const user = await makeUser();
    const address = ip();
    for (let i = 0; i < 3; i++) {
      await expect(
        login({
          identifier: user.email,
          password: "wrong",
          ipAddress: address,
        }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    }
  });

  it("is required after three failures, even with the right password", async () => {
    const user = await makeUser();
    const address = ip();
    for (let i = 0; i < 3; i++)
      await login({
        identifier: user.email,
        password: "wrong",
        ipAddress: address,
      }).catch(() => undefined);
    await expect(
      login({ identifier: user.email, password: PASSWORD, ipAddress: address }),
    ).rejects.toBeInstanceOf(CaptchaRequiredError);
  });

  it("is also required for a name that does not exist, and from another address", async () => {
    const ghost = `ghost-${randomUUID()}@authtest.local`;
    for (let i = 0; i < 3; i++)
      await login({ identifier: ghost, password: "x", ipAddress: ip() }).catch(
        () => undefined,
      );
    await expect(
      login({ identifier: ghost, password: "x", ipAddress: ip() }),
    ).rejects.toBeInstanceOf(CaptchaRequiredError);
  });

  it("accepts a correct answer once, then needs a new one", async () => {
    const user = await makeUser();
    const address = ip();
    for (let i = 0; i < 3; i++)
      await login({
        identifier: user.email,
        password: "wrong",
        ipAddress: address,
      }).catch(() => undefined);

    const id = await knownChallenge("ABC23");
    const result = await login({
      identifier: user.email,
      password: PASSWORD,
      captcha: { id, answer: " abc23 " },
      ipAddress: address,
    });
    expect(result.user.id).toBe(user.id);
    // The challenge is gone; a success also ended the run of failures.
    expect(await prisma.loginCaptcha.findUnique({ where: { id } })).toBeNull();
    await expect(
      login({ identifier: user.email, password: PASSWORD, ipAddress: address }),
    ).resolves.toBeTruthy();
  });

  it("a wrong answer burns the challenge and does not touch the password check", async () => {
    const user = await makeUser();
    const address = ip();
    for (let i = 0; i < 3; i++)
      await login({
        identifier: user.email,
        password: "wrong",
        ipAddress: address,
      }).catch(() => undefined);
    const id = await knownChallenge("ZZZZ2");
    await expect(
      login({
        identifier: user.email,
        password: PASSWORD,
        captcha: { id, answer: "NOPE2" },
        ipAddress: address,
      }),
    ).rejects.toMatchObject({ invalid: true });
    // Reusing the same id with the right answer no longer works.
    await expect(
      login({
        identifier: user.email,
        password: PASSWORD,
        captcha: { id, answer: "ZZZZ2" },
        ipAddress: address,
      }),
    ).rejects.toBeInstanceOf(CaptchaRequiredError);
    const fresh = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    // Only the three real wrong passwords counted towards the lockout.
    expect(fresh.failedLoginCount).toBe(3);
  });

  it("an expired challenge is refused and swept", async () => {
    const user = await makeUser();
    const address = ip();
    for (let i = 0; i < 3; i++)
      await login({
        identifier: user.email,
        password: "wrong",
        ipAddress: address,
      }).catch(() => undefined);
    const id = await knownChallenge("EXPR2");
    await prisma.loginCaptcha.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(
      login({
        identifier: user.email,
        password: PASSWORD,
        captcha: { id, answer: "EXPR2" },
        ipAddress: address,
      }),
    ).rejects.toBeInstanceOf(CaptchaRequiredError);
    await cleanupCaptchas();
    expect(await prisma.loginCaptcha.findUnique({ where: { id } })).toBeNull();
  });

  it("can be switched off with LOGIN_CAPTCHA_AFTER_FAILURES=0", async () => {
    const user = await makeUser();
    const address = ip();
    const was = config.LOGIN_CAPTCHA_AFTER_FAILURES;
    config.LOGIN_CAPTCHA_AFTER_FAILURES = 0;
    try {
      for (let i = 0; i < 4; i++)
        await login({
          identifier: user.email,
          password: "wrong",
          ipAddress: address,
        }).catch(() => undefined);
      const fresh = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(fresh.failedLoginCount).toBe(4);
    } finally {
      config.LOGIN_CAPTCHA_AFTER_FAILURES = was;
    }
  });
});
