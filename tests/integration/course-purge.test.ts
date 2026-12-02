// @vitest-environment node
import { mkdir, stat, writeFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { ConflictError } from "@/server/http/handler";
import { ForbiddenError } from "@/modules/authorization";
import {
  courseDeletionImpact,
  createCourse,
  addSection,
  addLesson,
  purgeCourse,
} from "@/modules/catalog";
import { enroll } from "@/modules/enrollment";
import { issueCertificate } from "@/modules/certificates";
import { resolveStorageKey } from "@/modules/files";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import {
  attachReadyVideo,
  cleanup,
  created,
  person,
  publishedCourse,
} from "../support/courses";

let teacher: Awaited<ReturnType<typeof person>>;
let otherTeacher: Awaited<ReturnType<typeof person>>;
let admin: Awaited<ReturnType<typeof person>>;

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  teacher = await person("INSTRUCTOR");
  otherTeacher = await person("INSTRUCTOR");
  admin = await person("ADMIN");
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

/** A file where the video's files would be. */
async function videoFile(videoId: string) {
  const dir = resolveStorageKey(config.STORAGE_PATH, `videos/${videoId}`);
  await mkdir(dir, { recursive: true });
  await writeFile(`${dir}/master.m3u8`, "#EXTM3U");
  return dir;
}
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

describe("permanent course deletion", () => {
  it("removes the course, its learners' records, certificates, videos and files; audits it", async () => {
    const learner = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Silinecek kurs");
    const dir = await videoFile(c.videoId);
    const enrollment = await enroll(learner.authz, c.id);
    await prisma.enrollment.update({
      where: { id: enrollment.id },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    await issueCertificate(enrollment.id);

    const impact = await courseDeletionImpact(admin.authz, c.id);
    expect(impact).toMatchObject({
      title: "Silinecek kurs",
      enrollments: 1,
      certificates: 1,
      videos: 1,
      needsManageAll: true,
    });

    const result = await purgeCourse(admin.authz, c.id);
    expect(result).toMatchObject({
      result: "PURGED",
      enrollments: 1,
      certificates: 1,
      videos: 1,
    });

    expect(await prisma.course.count({ where: { id: c.id } })).toBe(0);
    expect(
      await prisma.courseVersion.count({ where: { courseId: c.id } }),
    ).toBe(0);
    expect(await prisma.enrollment.count({ where: { courseId: c.id } })).toBe(
      0,
    );
    expect(await prisma.certificate.count({ where: { courseId: c.id } })).toBe(
      0,
    );
    expect(await prisma.video.count({ where: { id: c.videoId } })).toBe(0);
    expect(await exists(dir)).toBe(false);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "COURSE_PURGED", entityId: c.id },
    });
    expect(audit.actorId).toBe(admin.user.id);
    expect(audit.metadata).toMatchObject({
      title: "Silinecek kurs",
      enrollments: 1,
      certificates: 1,
      videos: 1,
    });
  });

  it("an owner may delete a course nobody has joined or published, but not one with learners", async () => {
    const draft = await createCourse(teacher.authz, { title: "Taslak kurs" });
    created.courses.push(draft.id);
    let d = await addSection(teacher.authz, draft.id, { title: "B" });
    d = await addLesson(teacher.authz, draft.id, d.sections[0].id, {
      title: "D",
    });
    const videoId = await attachReadyVideo(
      teacher.user.id,
      d.sections[0].lessons[0].id,
    );
    const dir = await videoFile(videoId);
    await purgeCourse(teacher.authz, draft.id);
    expect(await prisma.course.count({ where: { id: draft.id } })).toBe(0);
    expect(await exists(dir)).toBe(false);

    const live = await publishedCourse(teacher.authz, "Yayında kurs");
    await expect(purgeCourse(teacher.authz, live.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await prisma.course.count({ where: { id: live.id } })).toBe(1);
  });

  it("someone who does not own the course cannot delete it", async () => {
    const draft = await createCourse(teacher.authz, {
      title: "Başkasının kursu",
    });
    created.courses.push(draft.id);
    await expect(
      purgeCourse(otherTeacher.authz, draft.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      courseDeletionImpact(otherTeacher.authz, draft.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuses while a video is still being processed, and changes nothing", async () => {
    const c = await publishedCourse(teacher.authz, "İşlenen video kursu");
    await prisma.video.update({
      where: { id: c.videoId },
      data: { status: "PROCESSING" },
    });
    await expect(purgeCourse(admin.authz, c.id)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(await prisma.course.count({ where: { id: c.id } })).toBe(1);
    expect(await prisma.video.count({ where: { id: c.videoId } })).toBe(1);
  });

  it("keeps a video that a lesson of another course still uses", async () => {
    const a = await publishedCourse(teacher.authz, "Ortak video A");
    const b = await publishedCourse(teacher.authz, "Ortak video B");
    const dir = await videoFile(a.videoId);
    const lessonOfB = b.sections[0].lessons[0].id;
    await prisma.lesson.update({
      where: { id: lessonOfB },
      data: { videoId: a.videoId },
    });
    const result = await purgeCourse(admin.authz, a.id);
    expect(result.videos).toBe(0);
    expect(await prisma.video.count({ where: { id: a.videoId } })).toBe(1);
    expect(await exists(dir)).toBe(true);
    expect(await prisma.course.count({ where: { id: b.id } })).toBe(1);
  });
});
