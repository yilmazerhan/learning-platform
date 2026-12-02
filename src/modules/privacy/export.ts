/** A person's own data, as they may take it with them (KVKK madde 11). */
import { prisma } from "@/server/db";
import { writeAudit } from "@/modules/audit";

export async function exportMyData(userId: string) {
  const [
    user,
    enrollments,
    sessions,
    attempts,
    certificates,
    consents,
    notifications,
  ] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        email: true,
        displayName: true,
        firstName: true,
        lastName: true,
        jobTitle: true,
        username: true,
        createdAt: true,
        lastLoginAt: true,
        department: { select: { name: true } },
      },
    }),
    prisma.enrollment.findMany({
      where: { userId },
      include: {
        version: { select: { title: true, number: true } },
        lessonProgress: {
          select: {
            lessonId: true,
            cycle: true,
            coveredSec: true,
            completed: true,
            completedAt: true,
          },
        },
      },
    }),
    prisma.watchSession.findMany({
      where: { userId },
      include: {
        lesson: { select: { title: true } },
        intervals: { select: { startSec: true, endSec: true } },
      },
      orderBy: { startedAt: "asc" },
    }),
    prisma.quizAttempt.findMany({
      where: { userId, submittedAt: { not: null } },
      select: {
        cycle: true,
        attemptNo: true,
        startedAt: true,
        submittedAt: true,
        scorePercent: true,
        passed: true,
      },
      orderBy: { startedAt: "asc" },
    }),
    prisma.certificate.findMany({
      where: { userId },
      select: {
        number: true,
        courseTitle: true,
        issuedAt: true,
        revokedAt: true,
      },
    }),
    prisma.privacyConsent.findMany({
      where: { userId },
      select: { version: true, acceptedAt: true },
    }),
    prisma.notification.count({ where: { recipientId: userId } }),
  ]);
  await writeAudit({
    actorId: userId,
    action: "PERSONAL_DATA_EXPORTED",
    entityType: "User",
    entityId: userId,
  });
  return {
    exportedAt: new Date().toISOString(),
    profile: { ...user, department: user.department?.name ?? null },
    enrollments: enrollments.map((e) => ({
      course: e.version.title,
      version: e.version.number,
      source: e.source,
      status: e.status,
      enrolledAt: e.createdAt,
      dueAt: e.dueAt,
      completedAt: e.completedAt,
      lessons: e.lessonProgress.map((p) => ({
        cycle: p.cycle,
        watchedSec: Math.round(p.coveredSec),
        completed: p.completed,
        completedAt: p.completedAt,
      })),
    })),
    watchSessions: sessions.map((s) => ({
      lesson: s.lesson.title,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      cycle: s.cycle,
      acceptedSec: s.acceptedSec,
      ranges: s.intervals.map((i) => [i.startSec, i.endSec]),
    })),
    quizAttempts: attempts,
    certificates,
    privacyAcknowledgements: consents,
    notificationCount: notifications,
  };
}
