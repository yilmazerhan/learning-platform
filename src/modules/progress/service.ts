/**
 * Watch tracking. The player reports which stretches of a lesson it played;
 * the server decides what counts. A stretch counts at most once, only inside
 * the video, and only as far as real time since the last report allows at the
 * fastest playback speed. A lesson is finished when the counted stretches
 * cover it (within a small tolerance); finishing every lesson of a section
 * opens that section's quiz gate, through the section state machine.
 */
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { ConflictError, NotFoundError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import type { AuthorizedUser } from "@/modules/authorization";
import {
  applySectionEvent,
  completeEnrollmentIfDone,
  quizStatuses,
  type SectionQuizStatusDto,
  type SectionState,
} from "@/modules/assessments";
import {
  acceptClaim,
  coveredLength,
  isComplete,
  mergeIntervals,
  type Interval,
} from "./coverage";
import type { LearningDto, LearningLessonDto, WatchResultDto } from "./types";
import type { WatchSignalInput } from "./validation";

type Tx = Prisma.TransactionClient;

const percentOf = (covered: number, duration: number) =>
  duration > 0 ? Math.min(100, Math.floor((covered / duration) * 100)) : 0;

/** A report may cover at most this much real time, however long it has been since the last one. */
function maxGapSec(): number {
  return config.WATCH_SIGNAL_INTERVAL_SEC * 3;
}

function toIntervals(json: unknown): Interval[] {
  return Array.isArray(json)
    ? json.flatMap((x): Interval[] =>
        Array.isArray(x) && typeof x[0] === "number" && typeof x[1] === "number"
          ? [[x[0], x[1]]]
          : [],
      )
    : [];
}

async function courseProgressPercent(
  db: Tx | typeof prisma,
  enrollmentId: string,
  versionId: string,
): Promise<number> {
  const lessons = await db.lesson.findMany({
    where: { section: { versionId } },
    select: { id: true, section: { select: { id: true } } },
  });
  if (lessons.length === 0) return 0;
  const cycles = await db.sectionProgress.findMany({
    where: { enrollmentId },
    select: { sectionId: true, cycle: true },
  });
  const cycleOf = new Map(cycles.map((c) => [c.sectionId, c.cycle]));
  const done = await db.lessonProgress.findMany({
    where: {
      enrollmentId,
      completed: true,
      lessonId: { in: lessons.map((l) => l.id) },
    },
    select: { lessonId: true, cycle: true },
  });
  const sectionOf = new Map(lessons.map((l) => [l.id, l.section.id]));
  const finished = done.filter(
    (p) => p.cycle === (cycleOf.get(sectionOf.get(p.lessonId) ?? "") ?? 1),
  ).length;
  return Math.floor((finished / lessons.length) * 100);
}

/** Course progress for several enrollments at once: finished lessons over all lessons, 0–100. */
export async function progressPercents(
  enrollments: { id: string; versionId: string }[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const e of enrollments) {
    out.set(e.id, await courseProgressPercent(prisma, e.id, e.versionId));
  }
  return out;
}

/** Records one report from the signed-in person's player. */
export async function recordWatch(
  authz: AuthorizedUser,
  lessonId: string,
  input: WatchSignalInput,
  now: Date = new Date(),
): Promise<WatchResultDto> {
  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    include: {
      video: { select: { durationSec: true } },
      section: {
        select: {
          id: true,
          versionId: true,
          version: { select: { course: { select: { status: true } } } },
        },
      },
    },
  });
  if (!lesson) throw new NotFoundError();
  // An archived course is withdrawn: nothing more is recorded for it.
  if (lesson.section.version.course.status !== "ACTIVE")
    throw new NotFoundError();
  // The person must be enrolled in the very version this lesson belongs to.
  const enrollment = await prisma.enrollment.findFirst({
    where: {
      userId: authz.id,
      versionId: lesson.section.versionId,
      status: { in: ["ACTIVE", "COMPLETED"] },
    },
    select: { id: true, status: true },
  });
  if (!enrollment) throw new NotFoundError();
  const duration = lesson.video?.durationSec ?? 0;
  if (duration <= 0)
    throw new ConflictError("Bu dersin videosu henüz hazır değil.");

  return prisma.$transaction(async (tx) => {
    // The time budget belongs to the enrollment, not to one lesson: reports for
    // several lessons at once must not each claim the same real time. Serialize
    // on the enrollment row and measure from its last report.
    await tx.$queryRaw`SELECT id FROM "Enrollment" WHERE id = ${enrollment.id}::uuid FOR UPDATE`;
    const { lastWatchSignalAt, watchCreditSec } =
      await tx.enrollment.findUniqueOrThrow({
        where: { id: enrollment.id },
        select: { lastWatchSignalAt: true, watchCreditSec: true },
      });
    const sectionRow = await tx.sectionProgress.findUnique({
      where: {
        enrollmentId_sectionId: {
          enrollmentId: enrollment.id,
          sectionId: lesson.section.id,
        },
      },
    });
    const cycle = sectionRow?.cycle ?? 1;

    const created = await tx.lessonProgress.upsert({
      where: {
        enrollmentId_lessonId_cycle: {
          enrollmentId: enrollment.id,
          lessonId,
          cycle,
        },
      },
      create: { enrollmentId: enrollment.id, lessonId, cycle },
      update: {},
    });
    // Two tabs may report at once; serialize on the progress row.
    await tx.$queryRaw`SELECT id FROM "LessonProgress" WHERE id = ${created.id}::uuid FOR UPDATE`;
    const progress = await tx.lessonProgress.findUniqueOrThrow({
      where: { id: created.id },
    });

    let session = input.sessionId
      ? await tx.watchSession.findFirst({
          where: {
            id: input.sessionId,
            userId: authz.id,
            lessonId,
            enrollmentId: enrollment.id,
          },
        })
      : null;
    if (input.sessionId && !session) throw new NotFoundError();
    session ??= await tx.watchSession.create({
      data: {
        enrollmentId: enrollment.id,
        userId: authz.id,
        lessonId,
        cycle,
        startedAt: now,
      },
    });

    // Credit is a capped bucket: real time since the last report (at most
    // maxGapSec) earns WATCH_MAX_RATE seconds per second, the very first report
    // starts with one slack window, and accepted seconds spend it. So over any
    // period the accepted total is at most real time x rate + one slack window,
    // however many reports are sent, and idle pings cannot hoard a burst.
    const capSec =
      maxGapSec() * config.WATCH_MAX_RATE + config.WATCH_SIGNAL_SLACK_SEC;
    const elapsedSec = lastWatchSignalAt
      ? Math.min(
          maxGapSec(),
          Math.max(0, (now.getTime() - lastWatchSignalAt.getTime()) / 1000),
        )
      : 0;
    const budgetSec = lastWatchSignalAt
      ? Math.min(capSec, watchCreditSec + elapsedSec * config.WATCH_MAX_RATE)
      : config.WATCH_SIGNAL_SLACK_SEC;
    const claim = acceptClaim(
      input.intervals.map((i): Interval => [i.start, i.end]),
      { durationSec: duration, budgetSec },
    );

    const covered = mergeIntervals([
      ...toIntervals(progress.covered),
      ...claim.intervals,
    ]);
    const coveredSec = coveredLength(covered);
    const nowComplete = isComplete(
      coveredSec,
      duration,
      config.WATCH_COMPLETION_TOLERANCE_SEC,
    );
    const newlyComplete = nowComplete && !progress.completed;

    await tx.lessonProgress.update({
      where: { id: progress.id },
      data: {
        covered,
        coveredSec,
        completed: progress.completed || nowComplete,
        completedAt: newlyComplete ? now : progress.completedAt,
        lastPosition:
          input.position === undefined
            ? progress.lastPosition
            : Math.min(input.position, duration),
        lastSignalAt: now,
      },
    });
    await tx.enrollment.update({
      where: { id: enrollment.id },
      data: {
        lastWatchSignalAt: now,
        watchCreditSec: Math.max(0, budgetSec - claim.acceptedSec),
      },
    });
    const claimedSec = input.intervals.reduce(
      (n, i) => n + Math.max(0, i.end - i.start),
      0,
    );
    await tx.watchSession.update({
      where: { id: session.id },
      data: {
        reportedSec: { increment: claimedSec },
        acceptedSec: { increment: claim.acceptedSec },
        rejectedSec: { increment: claim.rejectedSec },
        ...(input.ended ? { endedAt: now } : {}),
      },
    });
    if (claim.intervals.length > 0) {
      await tx.watchInterval.createMany({
        data: claim.intervals.map(([startSec, endSec]) => ({
          sessionId: session.id,
          startSec,
          endSec,
        })),
      });
    }

    let state: SectionState = sectionRow?.state ?? "LOCKED";
    let unlocked = false;
    if (newlyComplete) {
      await writeAudit(
        {
          actorId: authz.id,
          action: "LESSON_COMPLETED",
          entityType: "Lesson",
          entityId: lessonId,
          metadata: { enrollmentId: enrollment.id, cycle },
        },
        tx,
      );
      const siblings = await tx.lesson.findMany({
        where: { sectionId: lesson.section.id },
        select: { id: true },
      });
      const done = await tx.lessonProgress.count({
        where: {
          enrollmentId: enrollment.id,
          cycle,
          completed: true,
          lessonId: { in: siblings.map((s) => s.id) },
        },
      });
      if (done === siblings.length) {
        const transition = await applySectionEvent(tx, {
          enrollmentId: enrollment.id,
          sectionId: lesson.section.id,
          event: "VIDEOS_WATCHED",
          actorId: authz.id,
          now,
        });
        unlocked = transition.changed;
        state = transition.state;
      }
    }
    // A section published without a quiz is finished when its videos are; and
    // an enrollment left ACTIVE with every section done (a lost race) is
    // completed here too, since this is re-evaluated on every report.
    if (newlyComplete || enrollment.status === "ACTIVE") {
      await completeEnrollmentIfDone(tx, enrollment.id, authz.id, now);
    }

    return {
      sessionId: session.id,
      lessonId,
      coveredSec,
      durationSec: duration,
      percent: percentOf(coveredSec, duration),
      completed: progress.completed || nowComplete,
      sectionState: state,
      sectionUnlocked: unlocked,
      courseProgressPercent: await courseProgressPercent(
        tx,
        enrollment.id,
        lesson.section.versionId,
      ),
    };
  });
}

/** Everything the learning screen needs, for the version this person is enrolled in. */
export async function getLearning(
  authz: AuthorizedUser,
  courseId: string,
): Promise<LearningDto> {
  const enrollment = await prisma.enrollment.findFirst({
    where: {
      userId: authz.id,
      courseId,
      status: { in: ["ACTIVE", "COMPLETED"] },
    },
  });
  if (!enrollment) throw new NotFoundError();
  const version = await prisma.courseVersion.findUniqueOrThrow({
    where: { id: enrollment.versionId },
    include: {
      sections: {
        orderBy: { position: "asc" },
        include: {
          lessons: {
            orderBy: { position: "asc" },
            include: {
              video: {
                select: {
                  id: true,
                  durationSec: true,
                  subtitles: { orderBy: { language: "asc" } },
                },
              },
            },
          },
        },
      },
    },
  });
  const [progress, sections] = await Promise.all([
    prisma.lessonProgress.findMany({ where: { enrollmentId: enrollment.id } }),
    prisma.sectionProgress.findMany({ where: { enrollmentId: enrollment.id } }),
  ]);
  const stateOf = new Map(sections.map((s) => [s.sectionId, s]));

  let lastTouched: { lessonId: string; at: number } | null = null;
  let firstOpen: string | null = null;
  let finished = 0;
  let total = 0;

  const out = version.sections.map((s) => {
    const sec = stateOf.get(s.id);
    const cycle = sec?.cycle ?? 1;
    const lessons = s.lessons.map((l): LearningLessonDto => {
      const p = progress.find((x) => x.lessonId === l.id && x.cycle === cycle);
      const duration = l.video?.durationSec ?? null;
      const completed = p?.completed ?? false;
      total += 1;
      if (completed) finished += 1;
      else {
        firstOpen ??= l.id;
        if (
          p?.lastSignalAt &&
          (!lastTouched || p.lastSignalAt.getTime() > lastTouched.at)
        ) {
          lastTouched = { lessonId: l.id, at: p.lastSignalAt.getTime() };
        }
      }
      return {
        id: l.id,
        title: l.title,
        description: l.description,
        videoId: l.video?.id ?? null,
        durationSec: duration,
        percent: duration ? percentOf(p?.coveredSec ?? 0, duration) : 0,
        completed,
        startAt: completed ? 0 : Math.max(0, p?.lastPosition ?? 0),
        furthest: completed
          ? (duration ?? 0)
          : toIntervals(p?.covered).reduce((m, [, e]) => Math.max(m, e), 0),
        subtitles: (l.video?.subtitles ?? []).map((x) => ({
          language: x.language,
          label: x.label,
        })),
      };
    });
    return {
      id: s.id,
      title: s.title,
      state: sec?.state ?? ("LOCKED" as const),
      cycle,
      quiz: null as SectionQuizStatusDto | null,
      lessons,
    };
  });
  const quizzes = await quizStatuses(
    enrollment.id,
    out.map((s) => ({ id: s.id, cycle: s.cycle })),
  );
  for (const s of out) s.quiz = quizzes.get(s.id) ?? null;

  return {
    enrollment: {
      id: enrollment.id,
      status: enrollment.status === "COMPLETED" ? "COMPLETED" : "ACTIVE",
      dueAt: enrollment.dueAt?.toISOString() ?? null,
      versionNumber: version.number,
    },
    course: {
      id: courseId,
      title: version.title,
      description: version.description,
      outcomes: (version.outcomes as string[]) ?? [],
      passRate: version.passRate,
    },
    sections: out,
    continueLessonId:
      (lastTouched as { lessonId: string } | null)?.lessonId ??
      firstOpen ??
      out[0]?.lessons[0]?.id ??
      null,
    progressPercent: total ? Math.floor((finished / total) * 100) : 0,
    signalIntervalSec: config.WATCH_SIGNAL_INTERVAL_SEC,
    maxRate: config.WATCH_MAX_RATE,
  };
}
