// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { NotFoundError } from "@/server/http/handler";
import {
  startAttempt,
  submitAttempt,
  type AttemptDto,
} from "@/modules/assessments";
import { getLearning, recordWatch } from "@/modules/progress";
import { assignCourse, cancelAssignment, enroll } from "@/modules/enrollment";
import { reconcileCertificates } from "@/modules/certificates";
import "@/modules/certificates/jobs";
import { pollOnce, reclaimStaleJobs, runClaimedJob } from "@/jobs/queue";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { cleanup, person, publishedCourse } from "../support/courses";
import { watchLessons } from "../support/watching";

let teacher: Awaited<ReturnType<typeof person>>;
let admin: Awaited<ReturnType<typeof person>>;
const t0 = new Date("2032-01-01T10:00:00Z");
const at = (sec: number) => new Date(t0.getTime() + sec * 1000);

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  teacher = await person("INSTRUCTOR");
  admin = await person("ADMIN");
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

async function setup(outline = [1]) {
  const course = await publishedCourse(
    teacher.authz,
    `Mantık ${randomUUID().slice(0, 6)}`,
    { outline, lessonDurationSec: 100, quizPassRate: 60 },
  );
  const learner = await person("PARTICIPANT");
  await enroll(learner.authz, course.id);
  const view = await getLearning(learner.authz, course.id);
  return {
    learner,
    course,
    view,
    lessons: view.sections.flatMap((s) => s.lessons.map((l) => l.id)),
    quizIds: view.sections.flatMap((s) => (s.quiz ? [s.quiz.quizId] : [])),
  };
}

/** A learner who has passed the only quiz: enrollment COMPLETED, certificate job queued. */
async function completedEnrollment() {
  const o = await setup();
  await watchLessons(o.learner.authz, o.lessons);
  const a = await startAttempt(o.learner.authz, o.quizIds[0]);
  await submitAttempt(o.learner.authz, a.id, rightAnswers(a));
  const e = await prisma.enrollment.findFirstOrThrow({
    where: { userId: o.learner.user.id, courseId: o.course.id },
  });
  expect(e.status).toBe("COMPLETED");
  return { ...o, e };
}

const rightAnswers = (a: AttemptDto) => ({
  answers: a.questions.map((q) => ({
    questionId: q.id,
    choiceIds: [q.choices[0].id],
  })),
});

describe("LOGIC-1 watch credit", () => {
  it("many back-to-back reports cannot out-run real time plus one slack window", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0];
    const open = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    let last = open;
    // 30 reports, one second apart, each claiming a fresh 3 s stretch.
    for (let i = 0; i < 30; i++) {
      last = await recordWatch(
        learner.authz,
        id,
        {
          sessionId: open.sessionId,
          intervals: [{ start: i * 3, end: i * 3 + 3 }],
        },
        at(i + 1),
      );
    }
    // 30 s of real time at 2x = 60 s, plus one slack window (5 s).
    expect(last.coveredSec).toBeLessThanOrEqual(65);
    expect(last.completed).toBe(false);
  });

  it("idle pings do not hoard credit for a later burst", async () => {
    const { learner, lessons } = await setup();
    const id = lessons[0];
    const open = await recordWatch(learner.authz, id, { intervals: [] }, at(0));
    for (let s = 15; s <= 3600; s += 15) {
      await recordWatch(
        learner.authz,
        id,
        { sessionId: open.sessionId, intervals: [] },
        at(s),
      );
    }
    const r = await recordWatch(
      learner.authz,
      id,
      { sessionId: open.sessionId, intervals: [{ start: 0, end: 100 }] },
      at(3615),
    );
    expect(r.completed).toBe(false);
    expect(r.coveredSec).toBeLessThanOrEqual(100);
    expect(r.coveredSec).toBeLessThan(98);
  });

  it("honest playback still completes", async () => {
    const { learner, lessons, course } = await setup();
    await watchLessons(learner.authz, lessons);
    const v = await getLearning(learner.authz, course.id);
    expect(v.sections[0].lessons[0].completed).toBe(true);
  });
});

describe("LOGIC-5 concurrent last quizzes", () => {
  it("two simultaneous passing submissions still complete the enrollment, once", async () => {
    const { learner, lessons, quizIds, course } = await setup([1, 1]);
    await watchLessons(learner.authz, lessons);
    const [a, b] = await Promise.all(
      quizIds.map((q) => startAttempt(learner.authz, q)),
    );
    await Promise.all([
      submitAttempt(learner.authz, a.id, rightAnswers(a)),
      submitAttempt(learner.authz, b.id, rightAnswers(b)),
    ]);
    const e = await prisma.enrollment.findFirstOrThrow({
      where: { userId: learner.user.id, courseId: course.id },
    });
    expect(e.status).toBe("COMPLETED");
    expect(
      await prisma.backgroundJob.count({
        where: { idempotencyKey: `certificate:${e.id}` },
      }),
    ).toBe(1);
  });

  it("recovers an enrollment stuck ACTIVE with every section PASSED", async () => {
    const { learner, lessons, quizIds, course } = await setup([1]);
    await watchLessons(learner.authz, lessons);
    const a = await startAttempt(learner.authz, quizIds[0]);
    await submitAttempt(learner.authz, a.id, rightAnswers(a));
    const e = await prisma.enrollment.findFirstOrThrow({
      where: { userId: learner.user.id, courseId: course.id },
    });
    // Simulate the lost race.
    await prisma.enrollment.update({
      where: { id: e.id },
      data: { status: "ACTIVE", completedAt: null },
    });
    await prisma.backgroundJob.deleteMany({
      where: { idempotencyKey: `certificate:${e.id}` },
    });
    await reconcileCertificates();
    const after = await prisma.enrollment.findUniqueOrThrow({
      where: { id: e.id },
    });
    expect(after.status).toBe("COMPLETED");
    expect(
      await prisma.backgroundJob.count({
        where: { idempotencyKey: `certificate:${e.id}` },
      }),
    ).toBe(1);
  });
});

describe("LOGIC-6 archived course and cancelled enrollment", () => {
  it("an archived course accepts no watching and no quiz start", async () => {
    const { learner, lessons, quizIds, course } = await setup();
    await watchLessons(learner.authz, lessons);
    await prisma.course.update({
      where: { id: course.id },
      data: { status: "ARCHIVED" },
    });
    await expect(
      recordWatch(learner.authz, lessons[0], { intervals: [] }, at(0)),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      startAttempt(learner.authz, quizIds[0]),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("an open attempt cannot be submitted after the course is archived, and completion is withheld", async () => {
    const { learner, lessons, quizIds, course } = await setup();
    await watchLessons(learner.authz, lessons);
    const a = await startAttempt(learner.authz, quizIds[0]);
    await prisma.course.update({
      where: { id: course.id },
      data: { status: "ARCHIVED" },
    });
    await expect(
      submitAttempt(learner.authz, a.id, rightAnswers(a)),
    ).rejects.toBeInstanceOf(NotFoundError);
    const e = await prisma.enrollment.findFirstOrThrow({
      where: { userId: learner.user.id, courseId: course.id },
    });
    expect(e.status).toBe("ACTIVE");
  });

  it("a cancelled assignment cannot submit a pre-opened attempt", async () => {
    const course = await publishedCourse(teacher.authz, "Atama iptal", {
      outline: [1],
      lessonDurationSec: 100,
      quizPassRate: 60,
    });
    const learner = await person("PARTICIPANT");
    const r = await assignCourse(admin.authz, {
      courseId: course.id,
      userIds: [learner.user.id],
      groupIds: [],
    });
    const view = await getLearning(learner.authz, course.id);
    await watchLessons(
      learner.authz,
      view.sections.flatMap((s) => s.lessons.map((l) => l.id)),
    );
    const a = await startAttempt(
      learner.authz,
      view.sections[0].quiz?.quizId ?? "",
    );
    await cancelAssignment(admin.authz, r.assigned[0].enrollmentId);
    await expect(
      submitAttempt(learner.authz, a.id, rightAnswers(a)),
    ).rejects.toBeInstanceOf(NotFoundError);
    const sec = await prisma.sectionProgress.findFirstOrThrow({
      where: { enrollmentId: r.assigned[0].enrollmentId },
    });
    expect(sec.state).toBe("OPEN");
  });

  it("no certificate is issued for an archived course", async () => {
    const { course, e } = await completedEnrollment();
    await prisma.course.update({
      where: { id: course.id },
      data: { status: "ARCHIVED" },
    });
    const { issueCertificate } = await import("@/modules/certificates");
    await expect(issueCertificate(e.id)).rejects.toThrow();
    expect(
      await prisma.certificate.count({ where: { enrollmentId: e.id } }),
    ).toBe(0);
  });
});

describe("LOGIC-7 assignment over a self-enrollment", () => {
  it("sets the due date and the assigned flag on the existing enrollment", async () => {
    const course = await publishedCourse(teacher.authz, "Atama ustu", {
      outline: [1],
    });
    const learner = await person("PARTICIPANT");
    const self = await enroll(learner.authz, course.id);
    const due = new Date(Date.now() + 14 * 86_400_000);
    const r = await assignCourse(admin.authz, {
      courseId: course.id,
      userIds: [learner.user.id],
      groupIds: [],
      dueAt: due.toISOString(),
    });
    expect(r.skipped).toEqual([]);
    expect(r.assigned.map((x) => x.userId)).toEqual([learner.user.id]);
    const rows = await prisma.enrollment.findMany({
      where: { userId: learner.user.id, courseId: course.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(self.id);
    expect(rows[0]).toMatchObject({
      source: "ASSIGNED",
      assignedById: admin.user.id,
    });
    expect(rows[0].dueAt?.toISOString()).toBe(due.toISOString());
    // Assigning again reports the existing state instead of changing it.
    const again = await assignCourse(admin.authz, {
      courseId: course.id,
      userIds: [learner.user.id],
      groupIds: [],
    });
    expect(again.skipped.map((x) => x.reason)).toEqual(["ALREADY_ENROLLED"]);
    expect(
      (
        await prisma.enrollment.findUniqueOrThrow({ where: { id: self.id } })
      ).dueAt?.toISOString(),
    ).toBe(due.toISOString());
  });
});

describe("LOGIC-8 certificate job recovery", () => {
  it("a stale job that has used its attempts is DEAD, not reclaimed forever", async () => {
    const job = await prisma.backgroundJob.create({
      data: {
        type: "TEMP_FILE_CLEANUP",
        payload: {},
        status: "RUNNING",
        attempts: 5,
        maxAttempts: 5,
        lockedAt: new Date(Date.now() - 3 * 3600_000),
        lockedBy: "gone",
      },
    });
    const fresh = await prisma.backgroundJob.create({
      data: {
        type: "TEMP_FILE_CLEANUP",
        payload: {},
        status: "RUNNING",
        attempts: 1,
        maxAttempts: 5,
        lockedAt: new Date(Date.now() - 3 * 3600_000),
        lockedBy: "gone",
      },
    });
    await reclaimStaleJobs();
    expect(
      (await prisma.backgroundJob.findUniqueOrThrow({ where: { id: job.id } }))
        .status,
    ).toBe("DEAD");
    expect(
      (
        await prisma.backgroundJob.findUniqueOrThrow({
          where: { id: fresh.id },
        })
      ).status,
    ).toBe("PENDING");
    await prisma.backgroundJob.deleteMany({
      where: { id: { in: [job.id, fresh.id] } },
    });
  });

  it("the reconcile re-queues a dead certificate job and the certificate gets issued", async () => {
    const { e } = await completedEnrollment();
    const key = `certificate:${e.id}`;
    await prisma.backgroundJob.update({
      where: { idempotencyKey: key },
      data: { status: "DEAD", attempts: 5, lastError: "boom" },
    });
    expect(await reconcileCertificates()).toBeGreaterThanOrEqual(1);
    const job = await prisma.backgroundJob.findUniqueOrThrow({
      where: { idempotencyKey: key },
    });
    expect(job).toMatchObject({ status: "PENDING", attempts: 0 });
    // A job that is already waiting is left alone.
    await prisma.backgroundJob.update({
      where: { idempotencyKey: key },
      data: { attempts: 2 },
    });
    await reconcileCertificates();
    expect(
      (
        await prisma.backgroundJob.findUniqueOrThrow({
          where: { idempotencyKey: key },
        })
      ).attempts,
    ).toBe(2);
    // Run exactly our job: the shared queue may hold many other tests' leftovers.
    await runClaimedJob(
      await prisma.backgroundJob.findUniqueOrThrow({
        where: { idempotencyKey: key },
      }),
    );
    expect(
      (
        await prisma.backgroundJob.findUniqueOrThrow({
          where: { idempotencyKey: key },
        })
      ).status,
    ).toBe("SUCCEEDED");
    const cert = await prisma.certificate.findUnique({
      where: { enrollmentId: e.id },
    });
    expect(cert?.storageKey).toBeTruthy();
  });

  it("recreates the job when it is missing altogether", async () => {
    const { e } = await completedEnrollment();
    await prisma.backgroundJob.deleteMany({
      where: { idempotencyKey: `certificate:${e.id}` },
    });
    await reconcileCertificates();
    expect(
      await prisma.backgroundJob.count({
        where: { idempotencyKey: `certificate:${e.id}`, status: "PENDING" },
      }),
    ).toBe(1);
  });
});
