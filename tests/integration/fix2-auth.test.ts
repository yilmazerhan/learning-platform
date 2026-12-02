import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { adminResetPassword, updateUser } from "@/modules/administration";
import {
  changePassword,
  completePasswordReset,
  hashPassword,
  InvalidCredentialsError,
  InvalidResetTokenError,
  login,
  requestPasswordReset,
} from "@/modules/auth/local";
import * as passwordModule from "@/modules/auth/local/password";
import { setAuthMethod } from "@/modules/auth/methods";
import { createSession, validateSession } from "@/modules/auth/session";

/** Second security audit: AUTH-2..AUTH-7. */

const PASSWORD = "Correct-Horse-9";
const userIds: string[] = [];

async function makeUser(
  overrides: Partial<Parameters<typeof prisma.user.create>[0]["data"]> = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `fix2-auth-${randomUUID()}@authtest.local`,
      displayName: "Fix2 Auth",
      firstName: "Fix2",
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

async function admin() {
  const user = await makeUser();
  const role = await prisma.role.findUniqueOrThrow({ where: { key: "ADMIN" } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  return user;
}

/** A reset link as the mail would carry it: only the hash is stored. */
async function resetToken(userId: string) {
  const raw = randomBytes(32).toString("base64url");
  await prisma.passwordResetToken.create({
    data: {
      userId,
      tokenHash: createHash("sha256").update(raw).digest("hex"),
      expiresAt: new Date(Date.now() + 60 * 60_000),
    },
  });
  return raw;
}

afterAll(async () => {
  await prisma.authMethodSetting.deleteMany({ where: { method: "SAML" } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("AUTH-3: a new user's mailed link sets the first password", () => {
  it("accepts a PENDING local user, activates the account, and the password then works", async () => {
    const user = await makeUser({ status: "PENDING", passwordHash: null });
    await requestPasswordReset(user.email);
    expect(
      await prisma.passwordResetToken.count({ where: { userId: user.id } }),
    ).toBe(1);

    const raw = await resetToken(user.id);
    await completePasswordReset(raw, "First-Password-12");
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.status).toBe("ACTIVE");
    const result = await login({
      identifier: user.email,
      password: "First-Password-12",
      ipAddress: "10.77.1.1",
    });
    expect(result.user.id).toBe(user.id);
  });

  it("still refuses disabled and locked accounts", async () => {
    for (const status of ["DISABLED", "LOCKED"] as const) {
      const user = await makeUser({ status });
      const raw = await resetToken(user.id);
      await expect(
        completePasswordReset(raw, "Another-Password-12"),
      ).rejects.toBeInstanceOf(InvalidResetTokenError);
    }
  });
});

describe("AUTH-4: admin actions void outstanding reset links", () => {
  it("an admin password reset does", async () => {
    const actor = await admin();
    const target = await makeUser();
    const raw = await resetToken(target.id);
    await adminResetPassword(target.id, "Admin-Set-Password-12", actor.id);
    await expect(
      completePasswordReset(raw, "Attacker-Password-12"),
    ).rejects.toBeInstanceOf(InvalidResetTokenError);
  });

  it("an e-mail change does", async () => {
    const actor = await admin();
    const target = await makeUser();
    const raw = await resetToken(target.id);
    await updateUser(
      target.id,
      { email: `moved-${randomUUID()}@authtest.local` },
      actor.id,
    );
    await expect(
      completePasswordReset(raw, "Attacker-Password-12"),
    ).rejects.toBeInstanceOf(InvalidResetTokenError);
  });
});

describe("AUTH-5: guessing the current password counts like a failed sign-in", () => {
  it("locks the account, ends its sessions and writes audit rows after LOCKOUT_THRESHOLD wrong guesses", async () => {
    const user = await makeUser();
    const { cookieValue } = await createSession({
      userId: user.id,
      authProvider: "LOCAL",
    });
    for (let i = 0; i < config.LOCKOUT_THRESHOLD; i++) {
      await expect(
        changePassword({
          userId: user.id,
          currentPassword: "wrong-current-1",
          newPassword: "Whatever-New-Password-12",
        }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    }
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.lockedUntil?.getTime() ?? 0).toBeGreaterThan(Date.now());
    expect(await validateSession(cookieValue)).toBeNull();
    const audit = await prisma.auditLog.findMany({
      where: { entityId: user.id, action: { startsWith: "AUTH_" } },
      select: { action: true },
    });
    expect(audit.map((a) => a.action)).toContain("AUTH_PASSWORD_CHANGE_FAILED");
    expect(audit.map((a) => a.action)).toContain("AUTH_LOCKED_OUT");
  });
});

describe("AUTH-7: switching a method off ends its sessions", () => {
  it("revokes live SAML sessions but not local ones", async () => {
    const actor = await admin();
    const samlUser = await makeUser({
      authProvider: "SAML",
      passwordHash: null,
      externalIdentityId: randomUUID(),
    });
    const localUser = await makeUser();
    const saml = await createSession({
      userId: samlUser.id,
      authProvider: "SAML",
    });
    const local = await createSession({
      userId: localUser.id,
      authProvider: "LOCAL",
    });
    expect(await validateSession(saml.cookieValue)).not.toBeNull();

    await setAuthMethod("SAML", false, actor.id);

    expect(await validateSession(saml.cookieValue)).toBeNull();
    expect(await validateSession(local.cookieValue)).not.toBeNull();
  });
});

describe("AUTH-2: a lock committed while the password is being verified still wins", () => {
  it("refuses the sign-in even though the password was right", async () => {
    const user = await makeUser();
    const spy = vi
      .spyOn(passwordModule, "verifyPassword")
      .mockImplementationOnce(async () => {
        // A parallel burst locks the account while this request is still verifying.
        await prisma.user.update({
          where: { id: user.id },
          data: { lockedUntil: new Date(Date.now() + 10 * 60_000) },
        });
        return true;
      });
    await expect(
      login({
        identifier: user.email,
        password: PASSWORD,
        ipAddress: "10.77.2.2",
      }),
    ).rejects.toMatchObject({ name: expect.stringMatching(/Locked|Error/) });
    spy.mockRestore();
    const sessions = await prisma.session.count({ where: { userId: user.id } });
    expect(sessions).toBe(0);
  });
});

describe("PT-5: expired and long-revoked sessions are cleaned up", () => {
  it("removes only sessions that can never be used again", async () => {
    const { cleanupSessions } = await import("@/modules/auth/session/jobs");
    const user = await makeUser();
    const mk = (data: { expiresAt: Date; revokedAt?: Date }) =>
      prisma.session.create({
        data: {
          userId: user.id,
          tokenHash: randomBytes(32).toString("hex"),
          authProvider: "LOCAL",
          ...data,
        },
      });
    const day = 24 * 60 * 60_000;
    const live = await mk({ expiresAt: new Date(Date.now() + day) });
    const expiredOld = await mk({ expiresAt: new Date(Date.now() - 3 * day) });
    const expiredRecently = await mk({
      expiresAt: new Date(Date.now() - 60_000),
    });
    const revokedOld = await mk({
      expiresAt: new Date(Date.now() + day),
      revokedAt: new Date(Date.now() - 40 * day),
    });
    const revokedRecently = await mk({
      expiresAt: new Date(Date.now() + day),
      revokedAt: new Date(Date.now() - 2 * day),
    });

    await cleanupSessions();

    const left = (
      await prisma.session.findMany({
        where: { userId: user.id },
        select: { id: true },
      })
    ).map((s) => s.id);
    expect(left.sort()).toEqual(
      [live.id, expiredRecently.id, revokedRecently.id].sort(),
    );
    expect(left).not.toContain(expiredOld.id);
    expect(left).not.toContain(revokedOld.id);
  });
});

describe("PT-4: malformed input is a client error, not a server error", () => {
  it("ignores a session cookie whose id is not a UUID, without touching the database", async () => {
    expect(await validateSession("not-a-uuid.secret")).toBeNull();
    expect(await validateSession("\u0000.secret")).toBeNull();
  });

  it("answers 422 to a sign-in identifier with a NUL byte", async () => {
    const { POST } = await import("@/app/api/v1/auth/login/route");
    const { NextRequest } = await import("next/server");
    const response = await POST(
      new NextRequest("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: config.APP_URL,
          "x-forwarded-for": "10.88.1.1",
        },
        body: JSON.stringify({ identifier: "a\u0000b@x.local", password: "x" }),
      }),
    );
    expect(response.status).toBe(422);
  });

  it("maps an invalid-id database error to 404 and a unique-constraint race to 409", async () => {
    const { NextRequest } = await import("next/server");
    const { protectedHandler } = await import("@/server/http/handler");
    const { acceptCurrentNotice } = await import("../support/consent");
    const user = await makeUser();
    await acceptCurrentNotice(user.id);
    const { cookieValue } = await createSession({
      userId: user.id,
      authProvider: "LOCAL",
    });
    const request = () =>
      new NextRequest("http://localhost:3000/api/v1/x", {
        headers: { cookie: `${config.SESSION_COOKIE_NAME}=${cookieValue}` },
      });
    const failing = (code: string) =>
      protectedHandler({}, async () => {
        throw Object.assign(new Error("db"), { code });
      });
    expect(
      (await failing("P2023")(request(), { params: Promise.resolve({}) }))
        .status,
    ).toBe(404);
    expect(
      (await failing("P2002")(request(), { params: Promise.resolve({}) }))
        .status,
    ).toBe(409);
    expect(
      (await failing("P9999")(request(), { params: Promise.resolve({}) }))
        .status,
    ).toBe(500);
  });

  it("answers a logo upload that is not multipart with a client error", async () => {
    const { receiveLogoUpload } = await import("@/modules/branding");
    const { FileRejectedError } = await import("@/server/http/handler");
    const body = new Response("plain text").body;
    await expect(receiveLogoUpload(body, "text/plain")).rejects.toBeInstanceOf(
      FileRejectedError,
    );
  });
});
