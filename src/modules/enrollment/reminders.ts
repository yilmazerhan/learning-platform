/**
 * Due-date reminders: one message at FIRST days before, one at FINAL days
 * before, one when the date passes. Each is recorded in `EnrollmentReminder`
 * under a unique key *in the same transaction* as its notification, so a
 * scheduler that fires twice (or two workers) sends it exactly once.
 */
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { writeNotification } from "@/modules/notifications";
import { courseUrl } from "./service";

const DAY_MS = 86_400_000;

type Kind = "FIRST" | "FINAL" | "OVERDUE";

/**
 * The one reminder that is due for an enrollment right now, or null.
 * Only the latest stage fires (a missed FIRST is not sent after FINAL), and a
 * stage whose moment had already passed when the assignment was made is skipped.
 */
export function dueReminder(
  e: { dueAt: Date; createdAt: Date },
  now: Date,
): Kind | null {
  if (now >= e.dueAt) return "OVERDUE";
  const finalAt = new Date(
    e.dueAt.getTime() - config.REMINDER_FINAL_DAYS * DAY_MS,
  );
  if (now >= finalAt && finalAt > e.createdAt) return "FINAL";
  const firstAt = new Date(
    e.dueAt.getTime() - config.REMINDER_FIRST_DAYS * DAY_MS,
  );
  if (now >= firstAt && firstAt > e.createdAt && now < finalAt) return "FIRST";
  return null;
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("tr-TR", {
    dateStyle: "long",
    timeZone: config.APP_TIMEZONE,
  }).format(date);
}

export async function sendDueReminders(
  now: Date = new Date(),
): Promise<number> {
  const candidates = await prisma.enrollment.findMany({
    where: {
      status: "ACTIVE",
      dueAt: { not: null },
      user: { status: "ACTIVE", deletedAt: null },
    },
    include: { version: { select: { title: true } } },
  });
  let sent = 0;
  for (const e of candidates) {
    if (!e.dueAt) continue;
    const kind = dueReminder({ dueAt: e.dueAt, createdAt: e.createdAt }, now);
    if (!kind) continue;
    const dueAt = e.dueAt;
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.enrollmentReminder.createMany({
        data: [{ enrollmentId: e.id, kind }],
        skipDuplicates: true,
      });
      if (claimed.count === 0) return;
      const overdue = kind === "OVERDUE";
      await writeNotification(
        {
          recipientId: e.userId,
          type: overdue ? "ASSIGNMENT_OVERDUE" : "ASSIGNMENT_DUE_SOON",
          title: overdue
            ? "Eğitimin son tarihi geçti"
            : "Eğitim son tarihi yaklaşıyor",
          body: overdue
            ? `"${e.version.title}" eğitiminin son tarihi (${formatDate(dueAt)}) geçti.`
            : `"${e.version.title}" eğitimini ${formatDate(dueAt)} tarihine kadar tamamlamanız gerekiyor.`,
          entityType: "course",
          entityId: e.courseId,
          email: {
            templateKey: overdue ? "assignment_overdue" : "assignment_due_soon",
            variables: {
              courseTitle: e.version.title,
              dueAt: formatDate(dueAt),
              courseUrl: courseUrl(e.courseId),
            },
          },
        },
        tx,
      );
      sent += 1;
    });
  }
  return sent;
}
