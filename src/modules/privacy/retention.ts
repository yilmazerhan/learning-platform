/**
 * Retention. A switched-off account keeps its records (certificates, attempts,
 * audit trail are evidence) but loses everything that identifies the person
 * once the retention period has passed. Counts in reports do not change: the
 * rows stay, only the name and contact data go.
 */
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { writeAudit } from "@/modules/audit";

const DAY = 86_400_000;

export async function anonymizeUser(
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { status: true, anonymizedAt: true },
  });
  if (!user || user.anonymizedAt || user.status === "ACTIVE") return false;
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: {
        displayName: "Anonim kullanıcı",
        firstName: "Anonim",
        lastName: "Kullanıcı",
        email: `anonim-${userId}@anonymized.invalid`,
        username: null,
        externalId: null,
        externalIdentityId: null,
        jobTitle: null,
        passwordHash: null,
        departmentId: null,
        managerId: null,
        timezone: null,
        status: "DISABLED",
        anonymizedAt: now,
      },
    });
    await tx.certificate.updateMany({
      where: { userId },
      data: { recipientName: "Anonim kullanıcı" },
    });
    await tx.session.deleteMany({ where: { userId } });
    await tx.notification.deleteMany({ where: { recipientId: userId } });
    await tx.notificationPreference.deleteMany({ where: { userId } });
    await tx.passwordResetToken.deleteMany({ where: { userId } });
    await tx.userGroup.deleteMany({ where: { userId } });
    await tx.userRole.deleteMany({ where: { userId } });
    await tx.loginAttempt.updateMany({
      where: { userId },
      data: { email: "anonim", ipAddress: null, userAgent: null },
    });
    await tx.emailLog.updateMany({
      where: { userId },
      data: { toAddress: "anonim@anonymized.invalid" },
    });
    await writeAudit(
      {
        actorId: null,
        action: "USER_ANONYMIZED",
        entityType: "User",
        entityId: userId,
      },
      tx,
    );
  });
  return true;
}

export interface RetentionResult {
  anonymized: number;
  notifications: number;
  emailLogs: number;
  jobs: number;
}

export async function runRetention(
  now: Date = new Date(),
): Promise<RetentionResult> {
  const before = (days: number) => new Date(now.getTime() - days * DAY);
  let anonymized = 0;
  if (config.RETENTION_ANONYMIZE_AFTER_DAYS > 0) {
    const cutoff = before(config.RETENTION_ANONYMIZE_AFTER_DAYS);
    const due = await prisma.user.findMany({
      where: {
        status: { not: "ACTIVE" },
        anonymizedAt: null,
        OR: [
          { directoryDeactivatedAt: { lt: cutoff } },
          { directoryDeactivatedAt: null, updatedAt: { lt: cutoff } },
        ],
      },
      select: { id: true },
    });
    for (const u of due) if (await anonymizeUser(u.id, now)) anonymized += 1;
  }
  const notifications =
    config.RETENTION_NOTIFICATION_DAYS > 0
      ? (
          await prisma.notification.deleteMany({
            where: {
              readAt: {
                not: null,
                lt: before(config.RETENTION_NOTIFICATION_DAYS),
              },
            },
          })
        ).count
      : 0;
  const emailLogs =
    config.RETENTION_EMAIL_LOG_DAYS > 0
      ? (
          await prisma.emailLog.deleteMany({
            where: {
              status: { in: ["SENT", "FAILED", "SUPPRESSED"] },
              queuedAt: { lt: before(config.RETENTION_EMAIL_LOG_DAYS) },
            },
          })
        ).count
      : 0;
  const jobs =
    config.RETENTION_JOB_DAYS > 0
      ? (
          await prisma.backgroundJob.deleteMany({
            where: {
              status: { in: ["SUCCEEDED", "DEAD", "CANCELLED"] },
              completedAt: { lt: before(config.RETENTION_JOB_DAYS) },
            },
          })
        ).count
      : 0;
  return { anonymized, notifications, emailLogs, jobs };
}
