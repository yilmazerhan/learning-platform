import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { NotFoundError } from "@/server/http/handler";
import {
  getLearning,
  recordWatch,
  watchSignalSchema,
  type LearningDto,
} from "@/modules/progress";
import { enroll } from "@/modules/enrollment";
import {
  openDraftVersion,
  transitionVersion,
  getCourse,
} from "@/modules/catalog";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { cleanup, person, publishedCourse } from "../support/courses";

let teacher: Awaited<ReturnType<typeof person>>;
const t0 = new Date("2031-01-01T10:00:00Z");
const at = (sec: number) => new Date(t0.getTime() + sec * 1000);
const iv = (...pairs: [number, number][]) =>
  pairs.map(([start, end]) => ({ start, end }));

/** Plays a lesson from 0 to `to`, reporting every 15 s of real time at normal speed. */
async function watchTo(
  learner: Awaited<ReturnType<typeof person>>,
  lessonId: string,
  to: number,
  startAt = 0,
) {
  const open = await recordWatch(
    learner.authz,
    lessonId,
    { intervals: [] },
    at(startAt),
  );
  let last = await recordWatch(
    learner.authz,
    lessonId,
    { sessionId: open.sessionId, intervals: [] },
    at(startAt),
  );
  for (let from = 0; from < to; from += 15) {
    const end = Math.min(to, from + 15);
    last = await recordWatch(
      learner.authz,
      lessonId,
      { sessionId: open.sessionId, intervals: iv([from, end]), position: end },
      at(startAt + end),
    );
  }
  return last;
}

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  teacher = await person("INSTRUCTOR");
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

/** A learner enrolled in a fresh course with the given outline and 100-second lessons. */
async function setup(outline = [1]) {
  const learner = await person("PARTICIPANT");
  const course = await publishedCourse(
    teacher.authz,
    `İzleme ${randomUUID().slice(0, 6)}`,
    {
      outline,
      lessonDurationSec: 100,
    },
  );
  await enroll(learner.authz, course.id);
  const learning = await getLearning(learner.authz, course.id);
  return {
    learner,
    course,
    learning,
    lessons: learning.sections.flatMap((s) => s.lessons),
  };
}

describe("what counts as watched", () => {
  it("counts honest, back-to-back reports and finishes the lesson at the end", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0].id;
    const open = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    let sec = 0;
    for (let start = 0; start < 100; start += 15) {
      sec += 15;
      const end = Math.min(100, start + 15);
      const r = await recordWatch(
        learner.authz,
        id,
        {
          sessionId: open.sessionId,
          intervals: iv([start, end]),
          position: end,
        },
        at(sec),
      );
      expect(r.coveredSec).toBe(end);
    }
    const done = await getLearning(
      learner.authz,
      (
        await prisma.lesson.findUniqueOrThrow({
          where: { id },
          select: {
            section: { select: { version: { select: { courseId: true } } } },
          },
        })
      ).section.version.courseId,
    );
    expect(done.sections[0].lessons[0]).toMatchObject({
      completed: true,
      percent: 100,
      startAt: 0,
    });
  });

  it("does not believe a forged claim for the whole video made a moment after opening", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0].id;
    const open = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    const r = await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: iv([0, 100]) },
      at(1),
    );
    expect(r.completed).toBe(false);
    // One second of real time buys 1 × max rate + slack seconds, no more.
    expect(r.coveredSec).toBeLessThanOrEqual(
      1 * config.WATCH_MAX_RATE + config.WATCH_SIGNAL_SLACK_SEC,
    );
    const session = await prisma.watchSession.findUniqueOrThrow({
      where: { id: open.sessionId },
    });
    expect(session.reportedSec).toBe(100);
    expect(session.rejectedSec).toBeGreaterThan(90);
  });

  it("allows the fastest playback speed, and no faster", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0].id;
    const open = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    // 15 s of real time at 2x: 30 s of video.
    const ok = await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: iv([0, 30]) },
      at(15),
    );
    expect(ok.coveredSec).toBe(30);
    // 15 s more claiming 3x.
    const fast = await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: iv([30, 75]) },
      at(30),
    );
    expect(fast.coveredSec).toBeLessThan(75);
    expect(fast.coveredSec).toBeLessThanOrEqual(
      30 + 15 * config.WATCH_MAX_RATE + config.WATCH_SIGNAL_SLACK_SEC,
    );
  });

  it("does not let a long silence buy a long claim", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0].id;
    const open = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    const r = await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: iv([0, 100]) },
      at(3 * 3600),
    );
    expect(r.completed).toBe(false);
    expect(r.coveredSec).toBeLessThanOrEqual(
      config.WATCH_SIGNAL_INTERVAL_SEC * 3 * config.WATCH_MAX_RATE +
        config.WATCH_SIGNAL_SLACK_SEC,
    );
  });

  it("counts overlapping and repeated seconds once", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0].id;
    const open = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: iv([0, 10], [5, 15], [0, 10]) },
      at(10),
    );
    const r = await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: iv([0, 15]) },
      at(20),
    );
    expect(r.coveredSec).toBe(15);
  });

  it("skipping ahead leaves a gap that must still be watched", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0].id;
    const open = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: iv([0, 20]) },
      at(15),
    );
    // Jump to 60 and watch to the end.
    let r = await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: iv([60, 100]) },
      at(35),
    );
    expect(r.coveredSec).toBe(60);
    expect(r.completed).toBe(false);
    r = await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: iv([20, 60]) },
      at(55),
    );
    expect(r.completed).toBe(true);
  });

  it("allows a small tolerance at the end and not more", async () => {
    const a = await setup();
    const r1 = await watchTo(a.learner, a.lessons[0].id, 98);
    expect(r1.completed).toBe(true);
    const b = await setup();
    const r2 = await watchTo(b.learner, b.lessons[0].id, 97);
    expect(r2.completed).toBe(false);
  });

  it("clips a claim to the video's length", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0].id;
    const open = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    const r = await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: iv([90, 5000]) },
      at(60),
    );
    expect(r.coveredSec).toBe(10);
  });

  it("records each session's accepted ranges for the report", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0].id;
    const open = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: iv([0, 12]), ended: true },
      at(15),
    );
    const session = await prisma.watchSession.findUniqueOrThrow({
      where: { id: open.sessionId },
      include: { intervals: true },
    });
    expect(session.endedAt).not.toBeNull();
    expect(session).toMatchObject({
      userId: learner.user.id,
      lessonId: id,
      acceptedSec: 12,
    });
    expect(session.intervals.map((i) => [i.startSec, i.endSec])).toEqual([
      [0, 12],
    ]);
  });
});

describe("opening the quiz gate", () => {
  const watchAll = (
    learner: Awaited<ReturnType<typeof person>>,
    lessonId: string,
    startAt: number,
  ) => watchTo(learner, lessonId, 100, startAt);

  it("opens only when every lesson of the section is finished", async () => {
    const { learner, lessons } = await setup([2, 1]);
    const first = await watchAll(learner, lessons[0].id, 0);
    expect(first.completed).toBe(true);
    expect(first).toMatchObject({
      sectionState: "LOCKED",
      sectionUnlocked: false,
    });
    const second = await watchAll(learner, lessons[1].id, 100);
    expect(second).toMatchObject({
      sectionState: "OPEN",
      sectionUnlocked: true,
    });
    expect(second.courseProgressPercent).toBe(66);

    // The next section is still shut.
    const course = await prisma.lesson.findUniqueOrThrow({
      where: { id: lessons[0].id },
      select: {
        section: { select: { version: { select: { courseId: true } } } },
      },
    });
    const view = await getLearning(
      learner.authz,
      course.section.version.courseId,
    );
    expect(view.sections.map((s) => s.state)).toEqual(["OPEN", "LOCKED"]);
    expect(
      await prisma.auditLog.count({
        where: { action: "SECTION_UNLOCKED", actorId: learner.user.id },
      }),
    ).toBe(1);
  });

  it("opens once however much more is watched afterwards", async () => {
    const { learner, lessons } = await setup([1]);
    const first = await watchAll(learner, lessons[0].id, 0);
    expect(first.sectionUnlocked).toBe(true);
    const again = await watchAll(learner, lessons[0].id, 500);
    expect(again).toMatchObject({
      sectionState: "OPEN",
      sectionUnlocked: false,
    });
    expect(
      await prisma.auditLog.count({
        where: { action: "LESSON_COMPLETED", actorId: learner.user.id },
      }),
    ).toBe(1);
  });
});

describe("whose progress it is", () => {
  it("answers 404 to someone who is not enrolled, whatever they send", async () => {
    const { lessons } = await setup();
    const stranger = await person("PARTICIPANT");
    await expect(
      recordWatch(stranger.authz, lessons[0].id, { intervals: iv([0, 5]) }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getLearning(stranger.authz, randomUUID()),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(
      await prisma.lessonProgress.count({ where: { lessonId: lessons[0].id } }),
    ).toBe(0);
  });

  it("will not take another person's session id", async () => {
    const a = await setup();
    const b = await person("PARTICIPANT");
    await enroll(b.authz, a.course.id);
    const mine = await recordWatch(
      a.learner.authz,
      a.lessons[0].id,
      { intervals: [] },
      at(0),
    );
    await expect(
      recordWatch(
        b.authz,
        a.lessons[0].id,
        { sessionId: mine.sessionId, intervals: iv([0, 3]) },
        at(1),
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      recordWatch(a.learner.authz, a.lessons[0].id, {
        sessionId: randomUUID(),
        intervals: [],
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("will not record for a cancelled enrollment", async () => {
    const { learner, course, lessons } = await setup();
    await prisma.enrollment.updateMany({
      where: { userId: learner.user.id, courseId: course.id },
      data: { status: "CANCELLED" },
    });
    await expect(
      recordWatch(learner.authz, lessons[0].id, { intervals: [] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("a person enrolled in version 1 cannot report on a lesson that exists only in version 2", async () => {
    const { learner, course } = await setup();
    await openDraftVersion(teacher.authz, course.id);
    const v2 = await getCourse(teacher.authz, course.id);
    await transitionVersion(teacher.authz, course.id, {
      action: "PUBLISH",
      versionId: v2.version.id,
    });
    const newLesson = v2.sections[0].lessons[0];
    await expect(
      recordWatch(learner.authz, newLesson.id, { intervals: iv([0, 1]) }),
    ).rejects.toBeInstanceOf(NotFoundError);
    // Still on their own version.
    expect(
      (await getLearning(learner.authz, course.id)).enrollment.versionNumber,
    ).toBe(1);
  });

  it("the body cannot carry a user, a score, or a completion flag", () => {
    for (const extra of [
      { userId: randomUUID() },
      { score: 100 },
      { completed: true },
      { coveredSec: 100 },
    ]) {
      expect(
        watchSignalSchema.safeParse({ intervals: [], ...extra }).success,
      ).toBe(false);
    }
    expect(
      watchSignalSchema.safeParse({
        intervals: [{ start: 0, end: 5, userId: "x" }],
      }).success,
    ).toBe(false);
    expect(
      watchSignalSchema.safeParse({ intervals: [{ start: -1, end: 5 }] })
        .success,
    ).toBe(false);
    expect(
      watchSignalSchema.safeParse({
        intervals: [{ start: 0, end: Number.NaN }],
      }).success,
    ).toBe(false);
    expect(
      watchSignalSchema.safeParse({
        intervals: Array.from({ length: 51 }, () => ({ start: 0, end: 1 })),
      }).success,
    ).toBe(false);
    expect(
      watchSignalSchema.safeParse({
        intervals: iv([0, 5]),
        position: 3,
        ended: false,
      }).success,
    ).toBe(true);
  });
});

describe("reloading and two tabs", () => {
  it("keeps progress across a reload and offers to continue where it stopped", async () => {
    const { learner, course, lessons } = await setup([2]);
    const open = await recordWatch(
      learner.authz,
      lessons[1].id,
      { intervals: [] },
      at(0),
    );
    await recordWatch(
      learner.authz,
      lessons[1].id,
      { sessionId: open.sessionId, intervals: iv([0, 30]), position: 30 },
      at(20),
    );
    const view: LearningDto = await getLearning(learner.authz, course.id);
    expect(view.continueLessonId).toBe(lessons[1].id);
    expect(view.sections[0].lessons[1]).toMatchObject({
      percent: 30,
      startAt: 30,
      completed: false,
    });
    expect(view.sections[0].lessons[0]).toMatchObject({
      percent: 0,
      completed: false,
    });
  });

  it("with nothing watched, continues at the first lesson", async () => {
    const { learner, course, lessons } = await setup([2]);
    expect((await getLearning(learner.authz, course.id)).continueLessonId).toBe(
      lessons[0].id,
    );
  });

  it("two tabs reporting at the same moment lose nothing and double-count nothing", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0].id;
    const a = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    const b = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    // Small claims, so the shared clock's order of arrival cannot matter.
    await Promise.all([
      recordWatch(
        learner.authz,
        id,
        { sessionId: a.sessionId, intervals: iv([0, 4], [2, 5]) },
        at(30),
      ),
      recordWatch(
        learner.authz,
        id,
        { sessionId: b.sessionId, intervals: iv([10, 14]) },
        at(31),
      ),
    ]);
    const row = await prisma.lessonProgress.findFirstOrThrow({
      where: { lessonId: id },
    });
    expect(row.coveredSec).toBe(9);
    expect(row.covered).toEqual([
      [0, 5],
      [10, 14],
    ]);
    expect(await prisma.watchSession.count({ where: { lessonId: id } })).toBe(
      2,
    );
  });

  it("two tabs share one clock: together they cannot out-run real time", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0].id;
    const a = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    const b = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    await recordWatch(
      learner.authz,
      id,
      { sessionId: a.sessionId, intervals: iv([0, 30]) },
      at(15),
    );
    const r = await recordWatch(
      learner.authz,
      id,
      { sessionId: b.sessionId, intervals: iv([30, 60]) },
      at(16),
    );
    // One second since the other tab reported buys at most 1 × rate + slack.
    expect(r.coveredSec).toBeLessThanOrEqual(
      30 + 1 * config.WATCH_MAX_RATE + config.WATCH_SIGNAL_SLACK_SEC,
    );
  });
});
