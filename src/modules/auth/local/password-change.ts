/** Authenticated password change — AUTHENTICATION.md §2. */
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { writeAudit } from "@/modules/audit";
import { revokeAllUserSessions } from "@/modules/auth/session";
import type { User } from "@/generated/prisma/client";
import { hashPassword, verifyPassword } from "./password";
import { checkPasswordPolicy } from "./password-policy";
import {
  assertPasswordNotReused,
  recordPasswordHistory,
} from "./password-history";
import { InvalidCredentialsError, PasswordPolicyError } from "./errors";
import { recordWrongPassword } from "./login";

export async function changePassword(input: {
  userId: string;
  currentPassword: string;
  newPassword: string;
  /** The session making this request — kept alive while every other session is revoked. */
  keepSessionId?: string;
}): Promise<User> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: input.userId },
  });

  if (user.authProvider !== "LOCAL" || !user.passwordHash) {
    throw new InvalidCredentialsError();
  }

  const currentOk = await verifyPassword(
    user.passwordHash,
    input.currentPassword,
  );
  if (!currentOk) {
    // Guessing the current password is guessing the password: it counts like a failed sign-in.
    const outcome = await recordWrongPassword(
      user.id,
      config.LOCKOUT_THRESHOLD,
    );
    await writeAudit({
      actorId: user.id,
      actorEmail: user.email,
      action: outcome.justLocked
        ? "AUTH_LOCKED_OUT"
        : "AUTH_PASSWORD_CHANGE_FAILED",
      entityType: "User",
      entityId: user.id,
    });
    if (outcome.justLocked) await revokeAllUserSessions(user.id, "ADMIN");
    throw new InvalidCredentialsError();
  }

  const violations = checkPasswordPolicy(input.newPassword, {
    email: user.email,
    displayName: user.displayName,
  });
  if (violations.length > 0) {
    throw new PasswordPolicyError(violations);
  }

  await assertPasswordNotReused(user, input.newPassword);
  const passwordHash = await hashPassword(input.newPassword);

  const updated = await prisma.$transaction(async (tx) => {
    await recordPasswordHistory(tx, user.id, user.passwordHash);
    const changed = await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        passwordUpdatedAt: new Date(),
        mustChangePassword: false,
      },
    });
    // A reset link requested before the change must not outlive it.
    await tx.passwordResetToken.deleteMany({
      where: { userId: user.id, usedAt: null },
    });
    await tx.session.updateMany({
      where: {
        userId: user.id,
        revokedAt: null,
        ...(input.keepSessionId ? { id: { not: input.keepSessionId } } : {}),
      },
      data: { revokedAt: new Date(), revokedReason: "PASSWORD_CHANGED" },
    });
    return changed;
  });

  await writeAudit({
    actorId: user.id,
    actorEmail: user.email,
    action: "AUTH_PASSWORD_CHANGED",
    entityType: "User",
    entityId: user.id,
  });

  return updated;
}
