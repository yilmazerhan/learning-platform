/** PASSWORD_HISTORY_COUNT — a new password may not repeat the current one or one of the last few before it. */
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { verifyPassword } from "./password";
import { PasswordPolicyError } from "./errors";

export async function assertPasswordNotReused(
  user: { id: string; passwordHash: string | null },
  newPassword: string,
): Promise<void> {
  const keep = config.PASSWORD_HISTORY_COUNT;
  if (keep < 1) return;
  const previous = await prisma.passwordHistory.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: keep,
    select: { passwordHash: true },
  });
  const hashes = [user.passwordHash, ...previous.map((p) => p.passwordHash)];
  for (const hash of hashes) {
    if (hash && (await verifyPassword(hash, newPassword))) {
      throw new PasswordPolicyError([
        "This password was used recently. Choose a different one.",
      ]);
    }
  }
}

/** Keeps the hash being replaced, trimmed to the configured count. Call inside the transaction that changes the password. */
export async function recordPasswordHistory(
  tx: Prisma.TransactionClient,
  userId: string,
  replacedHash: string | null,
): Promise<void> {
  const keep = config.PASSWORD_HISTORY_COUNT;
  if (keep < 1 || !replacedHash) return;
  await tx.passwordHistory.create({
    data: { userId, passwordHash: replacedHash },
  });
  const stale = await tx.passwordHistory.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    skip: keep,
    select: { id: true },
  });
  if (stale.length > 0) {
    await tx.passwordHistory.deleteMany({
      where: { id: { in: stale.map((s) => s.id) } },
    });
  }
}
