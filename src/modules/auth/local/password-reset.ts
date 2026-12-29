/**
 * Password reset — AUTHENTICATION.md §2. The request side never reveals
 * whether an email exists; the caller (route handler) must return the
 * same response either way. Delivery goes through `EmailService`
 * (Phase 17's `sendTemplatedEmail`) exactly like every other templated
 * email in the system.
 */
import { randomBytes, createHash } from "node:crypto";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { writeAudit } from "@/modules/audit";
import { sendTemplatedEmail } from "@/modules/email";
import { getPlatformName } from "@/modules/branding";
import type { User } from "@/generated/prisma/client";
import { hashPassword } from "./password";
import { checkPasswordPolicy } from "./password-policy";
import {
  assertPasswordNotReused,
  recordPasswordHistory,
} from "./password-history";
import { InvalidResetTokenError, PasswordPolicyError } from "./errors";

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A newly created account is PENDING until its owner sets a password with the mailed link. */
const CAN_SET_PASSWORD: ReadonlySet<string> = new Set(["ACTIVE", "PENDING"]);

/** Always resolves — the route handler returns the same message regardless of the outcome here. */
export async function requestPasswordReset(
  email: string,
  requestIp?: string | null,
): Promise<void> {
  const normalized = email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: normalized } });

  if (
    !user ||
    user.authProvider !== "LOCAL" ||
    !CAN_SET_PASSWORD.has(user.status) ||
    user.deletedAt
  ) {
    return;
  }

  const rawToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(
    Date.now() + config.PASSWORD_RESET_TTL_MINUTES * 60_000,
  );

  // Only the newest link works: issuing one voids every outstanding one.
  await prisma.$transaction([
    prisma.passwordResetToken.deleteMany({
      where: { userId: user.id, usedAt: null },
    }),
    prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(rawToken),
        expiresAt,
        requestedIp: requestIp ?? undefined,
      },
    }),
  ]);

  await sendTemplatedEmail({
    templateKey: "password_reset",
    to: user.email,
    variables: {
      appName: await getPlatformName(),
      resetUrl: `${config.APP_URL}/reset-password?token=${rawToken}`,
      ttlMinutes: config.PASSWORD_RESET_TTL_MINUTES,
    },
    userId: user.id,
  });

  await writeAudit({
    actorId: user.id,
    actorEmail: user.email,
    action: "AUTH_PASSWORD_RESET_REQUESTED",
    entityType: "User",
    entityId: user.id,
    ipAddress: requestIp,
  });
}

export async function completePasswordReset(
  rawToken: string,
  newPassword: string,
): Promise<User> {
  const tokenHash = hashToken(rawToken);
  const token = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (
    !token ||
    token.usedAt ||
    token.expiresAt <= new Date() ||
    token.user.authProvider !== "LOCAL" ||
    !CAN_SET_PASSWORD.has(token.user.status) ||
    token.user.deletedAt
  ) {
    throw new InvalidResetTokenError();
  }

  const violations = checkPasswordPolicy(newPassword, {
    email: token.user.email,
    displayName: token.user.displayName,
  });
  if (violations.length > 0) {
    throw new PasswordPolicyError(violations);
  }

  await assertPasswordNotReused(token.user, newPassword);
  const passwordHash = await hashPassword(newPassword);

  const updated = await prisma.$transaction(async (tx) => {
    // Claiming the token is the guard: of two parallel requests only one gets a row back.
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: token.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) throw new InvalidResetTokenError();
    await tx.passwordResetToken.deleteMany({
      where: { userId: token.userId, usedAt: null },
    });
    await recordPasswordHistory(tx, token.userId, token.user.passwordHash);
    const user = await tx.user.update({
      where: { id: token.userId },
      data: {
        passwordHash,
        passwordUpdatedAt: new Date(),
        mustChangePassword: false,
        failedLoginCount: 0,
        lockedUntil: null,
        // A new user's first password (the mailed link) is what activates the account.
        status: "ACTIVE",
      },
    });
    await tx.session.updateMany({
      where: { userId: token.userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: "PASSWORD_CHANGED" },
    });
    return user;
  });

  await writeAudit({
    actorId: updated.id,
    actorEmail: updated.email,
    action: "AUTH_PASSWORD_RESET_COMPLETED",
    entityType: "User",
    entityId: updated.id,
  });

  return updated;
}
