import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  CommentRequiredError,
  ConflictError,
  NotReadyError,
  WorkflowError,
} from "@/server/http/handler";
import {
  ForbiddenError,
  loadAuthorizedUser,
  type AuthorizedUser,
} from "@/modules/authorization";
import {
  addLesson,
  addSection,
  compareVersions,
  createCourse,
  deleteLesson,
  deleteSection,
  getCourse,
  getWorkflow,
  openDraftVersion,
  reorderOutline,
  transitionVersion,
  updateLesson,
  updateVersion,
  type CourseDetailDto,
} from "@/modules/catalog";
import { listNotifications } from "@/modules/notifications";
import { createUploadSession } from "@/modules/media";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { addQuiz } from "../support/courses";

const userIds: string[] = [];
const courseIds: string[] = [];

async function person(roleKey: "ADMIN" | "INSTRUCTOR" | "PARTICIPANT") {
  const user = await prisma.user.create({
    data: {
      email: `versions-${randomUUID()}@editortest.local`,
      displayName: `V ${roleKey}`,
      firstName: "V",
      lastName: roleKey,
      authProvider: "LOCAL",
      passwordHash: "argon2id$fake$hash$for$testing",
    },
  });
  userIds.push(user.id);
  const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  return loadAuthorizedUser(user.id);
}

/** A course with one section and one lesson whose video is READY — publishable as it stands. */
async function readyCourse(authz: AuthorizedUser, title = "Yayın kursu") {
  let course = await createCourse(authz, { title });
  courseIds.push(course.id);
  course = await addSection(authz, course.id, { title: "Giriş" });
  course = await addLesson(authz, course.id, course.sections[0].id, {
    title: "Ders 1",
  });
  await attachReadyVideo(authz, course.sections[0].lessons[0].id);
  await addQuiz(authz, course.id, course.sections[0].id);
  return getCourse(authz, course.id);
}

async function attachReadyVideo(authz: AuthorizedUser, lessonId: string) {
  const video = await prisma.video.create({
    data: {
      uploaderId: authz.id,
      status: "READY",
      originalName: "a.mp4",
      originalBytes: BigInt(1000),
      durationSec: 60,
      progressPercent: 100,
    },
  });
  await prisma.lesson.update({
    where: { id: lessonId },
    data: { videoId: video.id },
  });
  return video.id;
}

const act = (
  authz: AuthorizedUser,
  course: CourseDetailDto,
  action: "SUBMIT" | "WITHDRAW" | "APPROVE" | "REQUEST_CHANGES" | "PUBLISH",
  comment?: string,
) =>
  transitionVersion(authz, course.id, {
    action,
    versionId: course.version.id,
    comment,
  });

async function audit(entityId: string) {
  return (
    await prisma.auditLog.findMany({
      where: { entityId },
      orderBy: { createdAt: "asc" },
    })
  ).map((a) => a.action);
}

beforeAll(async () => {
  await bootstrapSystemData(prisma);
});
beforeEach(() => {
  config.COURSE_REVIEW_REQUIRED = false;
});
afterAll(async () => {
  config.COURSE_REVIEW_REQUIRED = false;
  await prisma.course.updateMany({
    where: { id: { in: courseIds } },
    data: { currentVersionId: null, publishedVersionId: null },
  });
  await prisma.course.deleteMany({ where: { id: { in: courseIds } } });
  await prisma.video.deleteMany({ where: { uploaderId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("publishing without review", () => {
  it("refuses an incomplete version and says what is missing", async () => {
    const teacher = await person("INSTRUCTOR");
    let course = await createCourse(teacher, { title: "Boş" });
    courseIds.push(course.id);
    const err = await act(teacher, course, "PUBLISH").catch((e) => e);
    expect(err).toBeInstanceOf(NotReadyError);
    expect(err.details.map((d: { message: string }) => d.message)).toContain(
      "En az bir bölüm ekleyin.",
    );

    course = await addSection(teacher, course.id, { title: "Boş bölüm" });
    const err2 = await act(teacher, course, "PUBLISH").catch((e) => e);
    expect(err2.details.map((d: { message: string }) => d.message)).toContain(
      '"Boş bölüm" bölümünde ders yok.',
    );

    course = await addLesson(teacher, course.id, course.sections[0].id, {
      title: "Videosuz",
    });
    const err3 = await act(teacher, course, "PUBLISH").catch((e) => e);
    expect(err3.details.map((d: { message: string }) => d.message)).toContain(
      '"Videosuz" dersinde video yok.',
    );

    const video = await prisma.video.create({
      data: {
        uploaderId: teacher.id,
        status: "PROCESSING",
        originalName: "a.mp4",
        originalBytes: BigInt(1),
      },
    });
    await prisma.lesson.update({
      where: { id: course.sections[0].lessons[0].id },
      data: { videoId: video.id },
    });
    const err4 = await act(teacher, course, "PUBLISH").catch((e) => e);
    expect(err4.details.map((d: { message: string }) => d.message)).toContain(
      '"Videosuz" dersinin videosu henüz hazır değil.',
    );
    expect((await getCourse(teacher, course.id)).version.status).toBe("DRAFT");
  });

  it("publishes, records who and when, and sets the live version", async () => {
    const teacher = await person("INSTRUCTOR");
    const course = await readyCourse(teacher);
    const before = await getWorkflow(teacher, course.id);
    expect(before.actions).toEqual(["PUBLISH"]);
    expect(before.issues).toEqual([]);

    const after = await act(teacher, course, "PUBLISH");
    expect(after.status).toBe("PUBLISHED");
    expect(after.actions).toEqual([]);
    expect(after.canOpenDraft).toBe(true);
    expect(after.publishedNumber).toBe(1);

    const row = await prisma.course.findUniqueOrThrow({
      where: { id: course.id },
    });
    expect(row.publishedVersionId).toBe(course.version.id);
    const version = await prisma.courseVersion.findUniqueOrThrow({
      where: { id: course.version.id },
    });
    expect(version.publishedAt).not.toBeNull();
    expect(await audit(course.version.id)).toContain(
      "COURSE_VERSION_PUBLISHED",
    );
  });

  it("a published version cannot be changed through any content operation", async () => {
    const teacher = await person("INSTRUCTOR");
    const course = await readyCourse(teacher);
    await act(teacher, course, "PUBLISH");
    const section = course.sections[0];
    const lesson = section.lessons[0];

    const attempts: Array<() => Promise<unknown>> = [
      () => updateVersion(teacher, course.id, { title: "Değişti" }),
      () => addSection(teacher, course.id, { title: "Yeni" }),
      () => addLesson(teacher, course.id, section.id, { title: "Yeni" }),
      () => updateLesson(teacher, course.id, lesson.id, { title: "Değişti" }),
      () => deleteLesson(teacher, course.id, lesson.id),
      () => deleteSection(teacher, course.id, section.id),
      () =>
        reorderOutline(teacher, course.id, {
          sections: [{ id: section.id, lessonIds: [lesson.id] }],
        }),
      () =>
        createUploadSession(teacher, {
          lessonId: lesson.id,
          filename: "x.mp4",
          sizeBytes: 10,
        }),
    ];
    for (const attempt of attempts) {
      await expect(attempt()).rejects.toBeInstanceOf(ConflictError);
    }
    const after = await getCourse(teacher, course.id);
    expect(after.version.title).toBe("Yayın kursu");
    expect(after.sections).toHaveLength(1);
  });

  it("only one of two simultaneous publishes wins", async () => {
    const teacher = await person("INSTRUCTOR");
    const course = await readyCourse(teacher);
    const results = await Promise.allSettled([
      act(teacher, course, "PUBLISH"),
      act(teacher, course, "PUBLISH"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failure = results.find((r) => r.status === "rejected");
    expect(failure?.status === "rejected" && failure.reason).toBeInstanceOf(
      WorkflowError,
    );
    expect(
      (await audit(course.version.id)).filter(
        (a) => a === "COURSE_VERSION_PUBLISHED",
      ),
    ).toHaveLength(1);
  });

  it("refuses an action from a stale screen", async () => {
    const teacher = await person("INSTRUCTOR");
    const course = await readyCourse(teacher);
    await expect(
      transitionVersion(teacher, course.id, {
        action: "PUBLISH",
        versionId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "STALE_RESOURCE" });
  });

  it("is limited to the course's own instructors", async () => {
    const teacher = await person("INSTRUCTOR");
    const other = await person("INSTRUCTOR");
    const participant = await person("PARTICIPANT");
    const course = await readyCourse(teacher);
    await expect(act(other, course, "PUBLISH")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(act(participant, course, "PUBLISH")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect((await getCourse(teacher, course.id)).version.status).toBe("DRAFT");
  });
});

describe("a new version of a published course", () => {
  async function publishedWithTwoLessons() {
    const teacher = await person("INSTRUCTOR");
    let course = await readyCourse(teacher);
    course = await addLesson(teacher, course.id, course.sections[0].id, {
      title: "Ders 2",
    });
    await attachReadyVideo(teacher, course.sections[0].lessons[1].id);
    course = await getCourse(teacher, course.id);
    await act(teacher, course, "PUBLISH");
    return { teacher, v1: course };
  }

  it("copies details, outline, videos and lesson keys into a fresh draft, leaving the live one as it was", async () => {
    const { teacher, v1 } = await publishedWithTwoLessons();
    const flow = await openDraftVersion(teacher, v1.id);
    expect(flow.status).toBe("DRAFT");

    const v2 = await getCourse(teacher, v1.id);
    expect(v2.version.number).toBe(2);
    expect(v2.version.title).toBe(v1.version.title);
    const old = v1.sections[0].lessons;
    const copy = v2.sections[0].lessons;
    expect(copy.map((l) => l.lessonKey)).toEqual(old.map((l) => l.lessonKey));
    expect(copy.map((l) => l.video?.id)).toEqual(old.map((l) => l.video?.id));
    expect(copy.map((l) => l.id)).not.toEqual(old.map((l) => l.id));

    // Editing the draft leaves the published version alone.
    await updateVersion(teacher, v1.id, { title: "Yeni başlık" });
    await updateLesson(teacher, v1.id, copy[0].id, { title: "Değişen ders" });
    const live = await prisma.courseVersion.findUniqueOrThrow({
      where: { id: v1.version.id },
      include: { sections: { include: { lessons: true } } },
    });
    expect(live.status).toBe("PUBLISHED");
    expect(live.title).toBe("Yayın kursu");
    expect(live.sections[0].lessons.map((l) => l.title).sort()).toEqual([
      "Ders 1",
      "Ders 2",
    ]);
    expect(
      (await prisma.course.findUniqueOrThrow({ where: { id: v1.id } }))
        .publishedVersionId,
    ).toBe(v1.version.id);
  });

  it("allows only one open draft at a time", async () => {
    const { teacher, v1 } = await publishedWithTwoLessons();
    await openDraftVersion(teacher, v1.id);
    await expect(openDraftVersion(teacher, v1.id)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("does not open a draft for a course that was never published", async () => {
    const teacher = await person("INSTRUCTOR");
    const course = await readyCourse(teacher);
    await expect(openDraftVersion(teacher, course.id)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("publishing it archives the previous live version", async () => {
    const { teacher, v1 } = await publishedWithTwoLessons();
    await openDraftVersion(teacher, v1.id);
    const v2 = await getCourse(teacher, v1.id);
    await act(teacher, v2, "PUBLISH");

    const rows = await prisma.courseVersion.findMany({
      where: { courseId: v1.id },
      orderBy: { number: "asc" },
    });
    expect(rows.map((r) => r.status)).toEqual(["ARCHIVED", "PUBLISHED"]);
    expect(
      (await prisma.course.findUniqueOrThrow({ where: { id: v1.id } }))
        .publishedVersionId,
    ).toBe(v2.version.id);
    expect(await audit(v1.version.id)).toContain("COURSE_VERSION_ARCHIVED");
  });

  it("compares versions: details, sections, and lessons added, removed and changed", async () => {
    const { teacher, v1 } = await publishedWithTwoLessons();
    await openDraftVersion(teacher, v1.id);
    let v2 = await getCourse(teacher, v1.id);
    await updateVersion(teacher, v1.id, { title: "Yeni başlık", passRate: 90 });
    await updateLesson(teacher, v1.id, v2.sections[0].lessons[0].id, {
      title: "Ders 1 (yeniden)",
    });
    await deleteLesson(teacher, v1.id, v2.sections[0].lessons[1].id);
    v2 = await addSection(teacher, v1.id, { title: "Ek bölüm" });
    v2 = await addLesson(teacher, v1.id, v2.sections[1].id, {
      title: "Ders 3",
    });

    const diff = await compareVersions(teacher, v1.id);
    expect(diff.from.number).toBe(1);
    expect(diff.to.number).toBe(2);
    expect(diff.details.map((d) => d.field).sort()).toEqual([
      "Geçme yüzdesi",
      "Kurs adı",
    ]);
    expect(diff.sections).toEqual({ added: ["Ek bölüm"], removed: [] });
    expect(diff.lessons.added).toEqual([
      { title: "Ders 3", section: "Ek bölüm" },
    ]);
    expect(diff.lessons.removed).toEqual([
      { title: "Ders 2", section: "Giriş" },
    ]);
    expect(diff.lessons.changed).toEqual([
      {
        title: "Ders 1 (yeniden)",
        changes: ['Başlık: "Ders 1" → "Ders 1 (yeniden)"'],
      },
    ]);
  });

  it("identical versions compare as no change", async () => {
    const { teacher, v1 } = await publishedWithTwoLessons();
    await openDraftVersion(teacher, v1.id);
    const diff = await compareVersions(teacher, v1.id);
    expect(diff.details).toEqual([]);
    expect(diff.lessons).toEqual({ added: [], removed: [], changed: [] });
  });
});

describe("publishing with review required", () => {
  beforeEach(() => {
    config.COURSE_REVIEW_REQUIRED = true;
  });

  it("walks draft → in review → approved → published, auditing and notifying each step", async () => {
    const teacher = await person("INSTRUCTOR");
    const reviewer = await person("ADMIN");
    const course = await readyCourse(teacher);

    await expect(act(teacher, course, "PUBLISH")).rejects.toBeInstanceOf(
      WorkflowError,
    );
    expect((await getWorkflow(teacher, course.id)).actions).toEqual(["SUBMIT"]);

    const submitted = await act(teacher, course, "SUBMIT");
    expect(submitted.status).toBe("IN_REVIEW");
    expect(submitted.actions).toEqual(["WITHDRAW"]);
    // An admin can also withdraw it (they manage every course).
    expect((await getWorkflow(reviewer, course.id)).actions).toEqual([
      "WITHDRAW",
      "APPROVE",
      "REQUEST_CHANGES",
    ]);
    expect(
      (await listNotifications(reviewer.id, "all")).map((n) => n.type),
    ).toContain("COURSE_REVIEW_REQUESTED");

    // Content is frozen while in review.
    await expect(
      updateVersion(teacher, course.id, { title: "x" }),
    ).rejects.toBeInstanceOf(ConflictError);

    const approved = await act(reviewer, course, "APPROVE", "İyi görünüyor");
    expect(approved.status).toBe("APPROVED");
    expect(
      (await listNotifications(teacher.id, "all")).map((n) => n.type),
    ).toContain("COURSE_APPROVED");
    await expect(
      updateVersion(teacher, course.id, { title: "x" }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect((await getWorkflow(teacher, course.id)).actions).toEqual([
      "PUBLISH",
    ]);
    expect((await act(teacher, course, "PUBLISH")).status).toBe("PUBLISHED");

    expect(await audit(course.version.id)).toEqual(
      expect.arrayContaining([
        "COURSE_VERSION_SUBMITTED",
        "COURSE_VERSION_APPROVED",
        "COURSE_VERSION_PUBLISHED",
      ]),
    );
  });

  it("changes requested needs a comment, reopens editing, and the instructor sees the note", async () => {
    const teacher = await person("INSTRUCTOR");
    const reviewer = await person("ADMIN");
    const course = await readyCourse(teacher);
    await act(teacher, course, "SUBMIT");

    await expect(
      act(reviewer, course, "REQUEST_CHANGES", "  "),
    ).rejects.toBeInstanceOf(CommentRequiredError);
    const sent = await act(
      reviewer,
      course,
      "REQUEST_CHANGES",
      "Ders 1'in sesi düşük",
    );
    expect(sent.status).toBe("CHANGES_REQUESTED");
    expect((await getWorkflow(teacher, course.id)).reviewNote).toBe(
      "Ders 1'in sesi düşük",
    );
    expect(
      (await listNotifications(teacher.id, "all")).find(
        (n) => n.type === "COURSE_CHANGES_REQUESTED",
      )?.body,
    ).toContain("sesi düşük");

    await updateVersion(teacher, course.id, { description: "Düzeltildi" });
    expect((await act(teacher, course, "SUBMIT")).status).toBe("IN_REVIEW");
    expect((await getWorkflow(teacher, course.id)).reviewNote).toBeNull();
  });

  it("the author can withdraw from review", async () => {
    const teacher = await person("INSTRUCTOR");
    const course = await readyCourse(teacher);
    await act(teacher, course, "SUBMIT");
    expect((await act(teacher, course, "WITHDRAW")).status).toBe("DRAFT");
    await updateVersion(teacher, course.id, { description: "Yeniden" });
  });

  it("nobody reviews their own submission, not even an admin", async () => {
    const admin = await person("ADMIN");
    const course = await readyCourse(admin);
    await act(admin, course, "SUBMIT");
    expect((await getWorkflow(admin, course.id)).actions).toEqual(["WITHDRAW"]);
    await expect(act(admin, course, "APPROVE")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect((await getCourse(admin, course.id)).version.status).toBe(
      "IN_REVIEW",
    );
  });

  it("an instructor, with no review permission, cannot approve", async () => {
    const teacher = await person("INSTRUCTOR");
    const colleague = await person("INSTRUCTOR");
    const course = await readyCourse(teacher);
    await act(teacher, course, "SUBMIT");
    await expect(act(colleague, course, "APPROVE")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(act(teacher, course, "APPROVE")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("a reviewer can read any course but cannot edit it", async () => {
    const teacher = await person("INSTRUCTOR");
    const course = await readyCourse(teacher);
    const reviewerUser = await prisma.user.create({
      data: {
        email: `versions-${randomUUID()}@editortest.local`,
        displayName: "Reviewer",
        firstName: "R",
        lastName: "R",
        authProvider: "LOCAL",
        passwordHash: "x",
      },
    });
    userIds.push(reviewerUser.id);
    const role = await prisma.role.create({
      data: { key: `REVIEWER_${randomUUID().slice(0, 8)}`, name: "Reviewer" },
    });
    const perms = await prisma.permission.findMany({
      where: { key: { in: ["COURSE_VIEW", "COURSE_REVIEW"] } },
    });
    await prisma.rolePermission.createMany({
      data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })),
    });
    await prisma.userRole.create({
      data: { userId: reviewerUser.id, roleId: role.id },
    });
    const reviewer = await loadAuthorizedUser(reviewerUser.id);
    try {
      await act(teacher, course, "SUBMIT");
      expect((await getCourse(reviewer, course.id)).version.status).toBe(
        "IN_REVIEW",
      );
      await expect(
        updateVersion(reviewer, course.id, { title: "x" }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      expect((await act(reviewer, course, "APPROVE")).status).toBe("APPROVED");
    } finally {
      await prisma.userRole.deleteMany({ where: { roleId: role.id } });
      await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
      await prisma.role.delete({ where: { id: role.id } });
    }
  });

  it("submitting needs a complete version, just like publishing", async () => {
    const teacher = await person("INSTRUCTOR");
    const course = await createCourse(teacher, { title: "Eksik" });
    courseIds.push(course.id);
    await expect(act(teacher, course, "SUBMIT")).rejects.toBeInstanceOf(
      NotReadyError,
    );
  });
});

describe("an archived course", () => {
  it("accepts no workflow action and offers none", async () => {
    const teacher = await person("INSTRUCTOR");
    const course = await readyCourse(teacher);
    await act(teacher, course, "PUBLISH");
    await prisma.course.update({
      where: { id: course.id },
      data: { status: "ARCHIVED" },
    });
    expect((await getWorkflow(teacher, course.id)).actions).toEqual([]);
    await expect(openDraftVersion(teacher, course.id)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });
});
