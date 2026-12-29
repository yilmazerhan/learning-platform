// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { toCsv } from "@/server/http/csv";
import { ForbiddenError } from "@/modules/authorization";
import { assignCourse, enroll } from "@/modules/enrollment";
import { startAttempt, submitAttempt } from "@/modules/assessments";
import { getLearning } from "@/modules/progress";
import { issueCertificate } from "@/modules/certificates";
import {
  REPORT_TYPES,
  reportCourseOptions,
  runReport,
} from "@/modules/reports";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { cleanup, person, publishedCourse } from "../support/courses";
import { watchLessons } from "../support/watching";

let storage: string;
let teacher: Awaited<ReturnType<typeof person>>;
let admin: Awaited<ReturnType<typeof person>>;
let course: Awaited<ReturnType<typeof publishedCourse>>;
let quizId = "";
let ada: Awaited<ReturnType<typeof person>>;
let bob: Awaited<ReturnType<typeof person>>;
let cem: Awaited<ReturnType<typeof person>>;

async function attempt(
  who: Awaited<ReturnType<typeof person>>,
  right: boolean,
) {
  const a = await startAttempt(who.authz, quizId);
  const qs = await prisma.question.findMany({
    where: { quizId },
    include: { choices: true },
  });
  return submitAttempt(who.authz, a.id, {
    answers: qs.map((q) => ({
      questionId: q.id,
      choiceIds: q.choices
        .filter((c) => c.isCorrect === right)
        .slice(0, 1)
        .map((c) => c.id),
    })),
  });
}

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  storage = await mkdtemp(path.join(tmpdir(), "lms-rep-"));
  config.STORAGE_PATH = storage;
  teacher = await person("INSTRUCTOR");
  admin = await person("ADMIN");
  course = await publishedCourse(teacher.authz, "Rapor Kursu", {
    lessonDurationSec: 100,
    quizPassRate: 100,
  });

  // Ada: finishes on the second attempt and gets a certificate.
  ada = await person("PARTICIPANT", { name: "Ada Tamamlayan" });
  await enroll(ada.authz, course.id);
  const view = await getLearning(ada.authz, course.id);
  quizId = view.sections[0].quiz?.quizId ?? "";
  const lessons = view.sections.flatMap((s) => s.lessons.map((l) => l.id));
  await watchLessons(ada.authz, lessons);
  await attempt(ada, false);
  await attempt(ada, true);
  const adaEnrollment = await prisma.enrollment.findFirstOrThrow({
    where: { userId: ada.user.id },
  });
  await issueCertificate(adaEnrollment.id);

  // Cem: three failures, sent back to the videos.
  cem = await person("PARTICIPANT", { name: '=HYPERLINK("x")' });
  await enroll(cem.authz, course.id);
  await watchLessons(cem.authz, lessons);
  for (let i = 0; i < 3; i++) await attempt(cem, false);

  // Bob: assigned, overdue, never started.
  bob = await person("PARTICIPANT", { name: "Bob Başlamayan" });
  await assignCourse(admin.authz, {
    courseId: course.id,
    userIds: [bob.user.id],
    groupIds: [],
    dueAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  await prisma.enrollment.updateMany({
    where: { userId: bob.user.id },
    data: { dueAt: new Date(Date.now() - 86_400_000) },
  });
});
afterAll(async () => {
  await prisma.certificate.deleteMany({ where: { courseId: course.id } });
  await cleanup();
  await rm(storage, { recursive: true, force: true });
  await prisma.$disconnect();
});

const filters = () => ({ courseId: course.id });
const by = (rows: Record<string, unknown>[], user: string) =>
  rows.find((r) => r.user === user);

describe("progress report", () => {
  it("lists each person's course progress, cycles, attempts and certificate (TC8)", async () => {
    const r = await runReport(admin.authz, "progress", filters());
    expect(r.rows).toHaveLength(3);
    expect(by(r.rows, "Ada Tamamlayan")).toMatchObject({
      status: "COMPLETED",
      progressPercent: 100,
      sectionsPassed: 1,
      sectionsTotal: 1,
      cycles: 1,
      quizAttempts: 2,
      certificateRevoked: "Hayır",
    });
    expect(by(r.rows, "Ada Tamamlayan")?.certificateNumber).toMatch(/^SRT-/);
    expect(by(r.rows, "Ada Tamamlayan")?.certificateDate).toBeTruthy();
    expect(by(r.rows, '=HYPERLINK("x")')).toMatchObject({
      status: "ACTIVE",
      cycles: 2,
      quizAttempts: 3,
      progressPercent: 0,
      certificateNumber: null,
    });
    expect(by(r.rows, "Bob Başlamayan")).toMatchObject({
      source: "Atandı",
      status: "ACTIVE",
      quizAttempts: 0,
    });
    expect(r.summary).toEqual([
      { label: "Kayıt", value: 3 },
      { label: "Tamamlayan", value: 1 },
      { label: "Devam eden", value: 2 },
    ]);
  });

  it("narrows to one person by id or by name", async () => {
    expect(
      (
        await runReport(admin.authz, "progress", {
          ...filters(),
          userId: ada.user.id,
        })
      ).rows,
    ).toHaveLength(1);
    expect(
      (
        await runReport(admin.authz, "progress", {
          ...filters(),
          q: "tamamlayan",
        })
      ).rows,
    ).toHaveLength(1);
    expect(
      (
        await runReport(admin.authz, "progress", {
          ...filters(),
          status: "COMPLETED",
        })
      ).rows,
    ).toHaveLength(1);
  });
});

describe("activity report", () => {
  it("lists a person's video watching and quiz attempts with time, cycle and score", async () => {
    const r = await runReport(admin.authz, "activity", {
      ...filters(),
      userId: ada.user.id,
    });
    const types = r.rows.map((x) => x.type);
    expect(types.filter((t) => t === "Video izleme")).toHaveLength(1);
    expect(types.filter((t) => t === "Sınav denemesi")).toHaveLength(2);
    expect(types).toContain("Sertifika");
    expect(types).toContain("Kayıt");
    const attempts = r.rows.filter((x) => x.type === "Sınav denemesi");
    expect(attempts.map((a) => a.detail).sort()).toEqual([
      "Puan %0 — kaldı",
      "Puan %100 — geçti",
    ]);
    const watch = r.rows.find((x) => x.type === "Video izleme");
    expect(watch).toMatchObject({
      item: "Ders 1",
      section: "Bölüm 1",
      cycle: 1,
    });
    expect(String(watch?.detail)).toContain("100 sn izlendi");
    // Newest first.
    const times = r.rows.map((x) => String(x.at));
    expect([...times].sort().reverse()).toEqual(times);
  });

  it("shows the second cycle of a person sent back to the videos", async () => {
    const r = await runReport(admin.authz, "activity", {
      ...filters(),
      userId: cem.user.id,
    });
    expect(r.rows.filter((x) => x.type === "Sınav denemesi")).toHaveLength(3);
    expect(r.summary.find((s) => s.label === "Sınav denemesi")?.value).toBe(3);
  });

  it("filters by date", async () => {
    const past = await runReport(admin.authz, "activity", {
      ...filters(),
      to: new Date("2000-01-01"),
    });
    expect(past.rows).toEqual([]);
  });
});

describe("course report", () => {
  it("counts enrollment, completion, stuck points and the attempt distribution", async () => {
    const r = await runReport(admin.authz, "course", filters());
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      course: "Rapor Kursu",
      section: "Bölüm 1",
      enrolled: 3,
      completedCourse: 1,
      unlocked: 2,
      passed: 1,
      stuckOpen: 0,
      rewatching: 1,
      passedFirstTry: 0,
      passedSecondTry: 1,
      passedThirdOrLater: 0,
      sentBackToVideos: 1,
    });
    expect(r.summary).toEqual([
      { label: "Kayıtlı", value: 3 },
      { label: "Tamamlayan", value: 1 },
      { label: "İptal", value: 0 },
    ]);
  });
});

describe("assignment report", () => {
  it("separates not started, in progress, completed and overdue", async () => {
    const r = await runReport(admin.authz, "assignments", filters());
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      user: "Bob Başlamayan",
      state: "Gecikti",
      assignedBy: admin.user.displayName,
    });
    const states = Object.fromEntries(r.summary.map((s) => [s.label, s.value]));
    expect(states).toMatchObject({ Gecikti: 1, Başlamadı: 0, Tamamladı: 0 });
    // Without a past due date the same person has not started.
    await prisma.enrollment.updateMany({
      where: { userId: bob.user.id },
      data: { dueAt: null },
    });
    expect(
      (
        await runReport(admin.authz, "assignments", {
          ...filters(),
          status: "Başlamadı",
        })
      ).rows,
    ).toHaveLength(1);
    await prisma.enrollment.updateMany({
      where: { userId: bob.user.id },
      data: { dueAt: new Date(Date.now() - 86_400_000) },
    });
  });
});

describe("certificate report", () => {
  it("says who got which certificate when, and whether it still stands", async () => {
    const r = await runReport(admin.authz, "certificates", filters());
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      user: "Ada Tamamlayan",
      course: "Rapor Kursu",
      state: "Geçerli",
    });
  });
});

describe("who sees what", () => {
  it("lets an instructor report on their own course only", async () => {
    const mine = await runReport(teacher.authz, "progress", {
      courseId: course.id,
    });
    expect(mine.rows).toHaveLength(3);
    const other = await person("INSTRUCTOR");
    for (const type of REPORT_TYPES) {
      await expect(
        runReport(other.authz, type, { courseId: course.id }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    }
    // Without naming a course, they only ever get their own.
    const everything = await runReport(other.authz, "progress", {});
    expect(everything.rows.filter((r) => r.course === "Rapor Kursu")).toEqual(
      [],
    );
    expect(
      (await reportCourseOptions(other.authz)).map((c) => c.id),
    ).not.toContain(course.id);
    expect(
      (await reportCourseOptions(teacher.authz)).map((c) => c.id),
    ).toContain(course.id);
  });

  it("refuses a participant", async () => {
    await expect(runReport(ada.authz, "progress", {})).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("audits every run", async () => {
    await runReport(admin.authz, "certificates", filters(), "csv");
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { action: "REPORT_RUN", actorId: admin.user.id },
      orderBy: { id: "desc" },
    });
    expect(row.metadata).toMatchObject({ format: "csv", courseId: course.id });
  });
});

describe("CSV", () => {
  it("defuses spreadsheet formulas in any cell", async () => {
    const r = await runReport(admin.authz, "progress", {
      ...filters(),
      userId: cem.user.id,
    });
    const csv = toCsv(r.rows, r.columns);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv.split("\r\n")[0]).toContain("Kişi");
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
  });

  it("writes the guard for every dangerous first character", () => {
    const rows = ["=1+1", "+1", "-1", "@x", "\tx", "\rx"].map((user) => ({
      user,
    }));
    const lines = toCsv(rows, [{ key: "user", header: "Kişi" }])
      .split("\r\n")
      .slice(1, 7);
    for (const line of lines) expect(line.replace(/^"/, "")).toMatch(/^'/);
  });
});
