// @vitest-environment node
import { randomUUID } from "node:crypto";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { ConflictError } from "@/server/http/handler";
import {
  ForbiddenError,
  loadAuthorizedUser,
  type AuthorizedUser,
  type PermissionKey,
} from "@/modules/authorization";
import {
  addInstructor,
  addLesson,
  addSection,
  authorizeLessonEdit,
  createCourse,
  deleteOrArchiveCourse,
  getCourse,
  removeInstructor,
  searchPeople,
} from "@/modules/catalog";
import { visibleCourseWhere } from "@/modules/enrollment";
import {
  createGroup,
  createRole,
  retryJob,
  runJobScheduleNow,
  setGroupRoles,
  setUserEnabled,
  updateDepartment,
  updateDepartmentSchema,
  updateGroup,
  updateGroupSchema,
  updateJobSchedule,
  jobScheduleUpdateSchema,
} from "@/modules/administration";
import { renderTemplate } from "@/modules/email/render";
import {
  appendChunk,
  canAccessVideo,
  completeUpload,
  createUploadSession,
  deleteSubtitle,
  putSubtitle,
} from "@/modules/media";
import { safeDecodeURIComponent } from "@/server/http/params";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { attachReadyVideo, cleanup, created, person } from "../support/courses";
import { fakeMp4 } from "../support/video-fixtures";

/** Second security audit: AUTHZ-1..5, 7, 8 and the matching INJ findings. */

// The probe is the slow step the audit raced against; the tests decide when it returns.
const probeGate = vi.hoisted(() => ({
  wait: null as null | Promise<void>,
  started: null as null | (() => void),
}));
vi.mock("@/modules/media/ffmpeg", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/media/ffmpeg")>();
  return {
    ...actual,
    probe: async () => {
      probeGate.started?.();
      await probeGate.wait;
      return { durationSec: 5, width: 640, height: 360 };
    },
  };
});

let storage: string;
const roleIds: string[] = [];
const jobIds: bigint[] = [];
const scheduleKeys: string[] = [];
let admin: Awaited<ReturnType<typeof person>>;

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  storage = await mkdtemp(path.join(tmpdir(), "lms-fix2-"));
  config.STORAGE_PATH = storage;
  config.STORAGE_TMP_PATH = path.join(storage, "tmp");
  admin = await person("ADMIN");
});

afterAll(async () => {
  await prisma.backgroundJob.deleteMany({
    where: { OR: [{ id: { in: jobIds } }, { type: "VIDEO_TRANSCODE" }] },
  });
  await prisma.jobSchedule.deleteMany({ where: { key: { in: scheduleKeys } } });
  await prisma.uploadSession.deleteMany({
    where: { userId: { in: created.users } },
  });
  await cleanup();
  await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
  await rm(storage, { recursive: true, force: true });
  await prisma.$disconnect();
});

async function actorWith(...keys: PermissionKey[]) {
  const role = await createRole(
    {
      key: `FX_${randomUUID().slice(0, 8).toUpperCase()}`,
      name: "Fix2 role",
      permissionKeys: keys,
    },
    admin.user.id,
  );
  roleIds.push(role.id);
  const { user } = await person("PARTICIPANT");
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  return { user, authz: await loadAuthorizedUser(user.id) };
}

async function courseWithLesson(teacher: AuthorizedUser) {
  let course = await createCourse(teacher, { title: "Fix2 kursu" });
  created.courses.push(course.id);
  course = await addSection(teacher, course.id, { title: "Bölüm" });
  course = await addLesson(teacher, course.id, course.sections[0].id, {
    title: "Ders",
  });
  return { courseId: course.id, lessonId: course.sections[0].lessons[0].id };
}

const body = (buf: Buffer) =>
  Readable.toWeb(Readable.from(buf)) as unknown as ReadableStream<Uint8Array>;

async function fullSession(authz: AuthorizedUser, lessonId: string) {
  const file = fakeMp4();
  const session = await createUploadSession(authz, {
    lessonId,
    filename: "a.mp4",
    sizeBytes: file.length,
  });
  await appendChunk(authz, session.id, 0, body(file), file.length);
  return session;
}

/** Holds the course lock and flips the version, the way a transition does, until `release` is called. */
async function holdTransition(courseId: string) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let locked!: () => void;
  const isLocked = new Promise<void>((r) => (locked = r));
  const tx = prisma.$transaction(async (t) => {
    await t.$queryRaw`SELECT id FROM "Course" WHERE id = ${courseId}::uuid FOR UPDATE`;
    const course = await t.course.findUniqueOrThrow({
      where: { id: courseId },
      select: { currentVersionId: true },
    });
    await t.courseVersion.update({
      where: { id: course.currentVersionId ?? "" },
      data: { status: "IN_REVIEW" },
    });
    locked();
    await gate;
  });
  await isLocked;
  return { release, done: tx };
}

const pending = (p: Promise<unknown>) =>
  Promise.race([
    p.then(
      () => "settled",
      () => "settled",
    ),
    new Promise((r) => setTimeout(() => r("pending"), 400)),
  ]);

describe("AUTHZ-1 / INJ-1 / INJ-2: serialized completion of an upload", () => {
  it("refuses to attach a video when the version was locked while the probe ran", async () => {
    const teacher = (await person("INSTRUCTOR")).authz;
    const { courseId, lessonId } = await courseWithLesson(teacher);
    const session = await fullSession(teacher, lessonId);

    let started!: () => void;
    const probing = new Promise<void>((r) => (started = r));
    let proceed!: () => void;
    probeGate.started = started;
    probeGate.wait = new Promise<void>((r) => (proceed = r));

    const completing = completeUpload(teacher, session.id);
    const assertion = expect(completing).rejects.toBeInstanceOf(ConflictError);
    await probing;
    // The instructor submits/publishes while ffprobe is still running.
    await prisma.courseVersion.updateMany({
      where: { courseId },
      data: { status: "IN_REVIEW" },
    });
    proceed();
    await assertion;
    probeGate.wait = null;
    probeGate.started = null;

    const lesson = await prisma.lesson.findUniqueOrThrow({
      where: { id: lessonId },
    });
    expect(lesson.videoId).toBeNull();
    expect(
      await prisma.video.count({ where: { uploaderId: teacher.id } }),
    ).toBe(0);
  });

  it("waits for a transition holding the course lock, then refuses", async () => {
    const teacher = (await person("INSTRUCTOR")).authz;
    const { courseId, lessonId } = await courseWithLesson(teacher);
    const session = await fullSession(teacher, lessonId);

    const held = await holdTransition(courseId);
    const completing = completeUpload(teacher, session.id);
    const assertion = expect(completing).rejects.toBeInstanceOf(ConflictError);
    // The probe returns at once; the write must still be waiting for the lock.
    expect(await pending(completing)).toBe("pending");
    held.release();
    await held.done;
    await assertion;
    expect(
      (await prisma.lesson.findUniqueOrThrow({ where: { id: lessonId } }))
        .videoId,
    ).toBeNull();
  });

  it("section, lesson and outline edits wait for the lock and then see the locked version", async () => {
    const teacher = (await person("INSTRUCTOR")).authz;
    const { courseId } = await courseWithLesson(teacher);
    const held = await holdTransition(courseId);
    const edit = addSection(teacher, courseId, { title: "Geç kaldı" });
    const assertion = expect(edit).rejects.toBeInstanceOf(ConflictError);
    expect(await pending(edit)).toBe("pending");
    held.release();
    await held.done;
    await assertion;
    expect((await getCourse(teacher, courseId)).sections).toHaveLength(1);
  });

  it("two parallel completes produce one video, and the file is in place before the job exists", async () => {
    const teacher = (await person("INSTRUCTOR")).authz;
    const { lessonId } = await courseWithLesson(teacher);
    const session = await fullSession(teacher, lessonId);

    const [a, b] = await Promise.all([
      completeUpload(teacher, session.id),
      completeUpload(teacher, session.id),
    ]);
    expect(a.videoId).toBe(b.videoId);
    expect(
      await prisma.video.count({ where: { uploaderId: teacher.id } }),
    ).toBe(1);
    const video = await prisma.video.findUniqueOrThrow({
      where: { id: a.videoId },
    });
    await expect(
      access(path.join(storage, video.originalKey ?? "")),
    ).resolves.toBeUndefined();
    expect(
      await prisma.backgroundJob.count({
        where: { idempotencyKey: `transcode:${a.videoId}` },
      }),
    ).toBe(1);
  });

  it("authorizeLessonEdit inside a transaction judges the version under the course lock", async () => {
    const teacher = (await person("INSTRUCTOR")).authz;
    const { courseId, lessonId } = await courseWithLesson(teacher);
    await expect(
      prisma.$transaction((tx) => authorizeLessonEdit(teacher, lessonId, tx)),
    ).resolves.toMatchObject({ courseId });
  });
});

describe("AUTHZ-1: subtitles are serialized with transitions", () => {
  it("put and delete wait for the lock and are then refused on a locked version", async () => {
    const teacher = (await person("INSTRUCTOR")).authz;
    const { courseId, lessonId } = await courseWithLesson(teacher);
    const videoId = await attachReadyVideo(teacher.id, lessonId);
    const vtt = Buffer.from("WEBVTT\n\n00:00.000 --> 00:01.000\nmerhaba\n");

    await putSubtitle(teacher, videoId, {
      language: "tr",
      label: "TR",
      content: vtt,
    });
    const held = await holdTransition(courseId);
    const put = putSubtitle(teacher, videoId, {
      language: "en",
      label: "EN",
      content: vtt,
    });
    const del = deleteSubtitle(teacher, videoId, "tr");
    const a1 = expect(put).rejects.toBeInstanceOf(ConflictError);
    const a2 = expect(del).rejects.toBeInstanceOf(ConflictError);
    expect(await pending(put)).toBe("pending");
    held.release();
    await held.done;
    await a1;
    await a2;
    const rows = await prisma.subtitle.findMany({ where: { videoId } });
    expect(rows.map((r) => r.language)).toEqual(["tr"]);
  });
});

describe("INJ hardening: per-user cap on open upload sessions", () => {
  it("allows UPLOAD_MAX_OPEN_SESSIONS open sessions, even when opened in parallel", async () => {
    const teacher = (await person("INSTRUCTOR")).authz;
    const { lessonId } = await courseWithLesson(teacher);
    const open = () =>
      createUploadSession(teacher, {
        lessonId,
        filename: "a.mp4",
        sizeBytes: 1000,
      });
    const results = await Promise.allSettled(
      Array.from({ length: config.UPLOAD_MAX_OPEN_SESSIONS + 3 }, open),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(
      config.UPLOAD_MAX_OPEN_SESSIONS,
    );
    expect(
      results.filter(
        (r) => r.status === "rejected" && r.reason instanceof ConflictError,
      ),
    ).toHaveLength(3);
    // Another person is not affected.
    const other = (await person("INSTRUCTOR")).authz;
    const second = await courseWithLesson(other);
    await expect(
      createUploadSession(other, {
        lessonId: second.lessonId,
        filename: "a.mp4",
        sizeBytes: 1000,
      }),
    ).resolves.toBeTruthy();
  });
});

describe("AUTHZ-2: JOB_EDIT does not reach the directory sync", () => {
  it("run-now, retry and schedule changes of the directory job need DIRECTORY_EDIT", async () => {
    const schedule = await prisma.jobSchedule.create({
      data: {
        key: `fx2-${randomUUID()}`,
        jobType: "DIRECTORY_SYNC",
        cronExpression: "0 2 * * *",
        isEnabled: false,
      },
    });
    scheduleKeys.push(schedule.key);
    const operator = await actorWith("JOB_EDIT");
    const both = await actorWith("JOB_EDIT", "DIRECTORY_EDIT");

    await expect(
      runJobScheduleNow(schedule.key, operator.user.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      updateJobSchedule(
        schedule.key,
        { cronExpression: "0 3 * * *" },
        operator.user.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const dead = await prisma.backgroundJob.create({
      data: { type: "DIRECTORY_SYNC", status: "DEAD", payload: {} },
    });
    jobIds.push(dead.id);
    await expect(retryJob(dead.id, operator.user.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    const ran = await runJobScheduleNow(schedule.key, both.user.id);
    jobIds.push(BigInt(ran.id));
    await expect(retryJob(dead.id, both.user.id)).resolves.toBeTruthy();
  });

  it("other job types stay with JOB_EDIT, and a bad cron or time zone is refused", async () => {
    const other = await prisma.jobSchedule.findFirst({
      where: { jobType: { not: "DIRECTORY_SYNC" } },
    });
    const operator = await actorWith("JOB_EDIT");
    if (other) {
      const ran = await runJobScheduleNow(other.key, operator.user.id);
      jobIds.push(BigInt(ran.id));
    }
    expect(
      jobScheduleUpdateSchema.safeParse({ cronExpression: "not a cron" })
        .success,
    ).toBe(false);
    expect(
      jobScheduleUpdateSchema.safeParse({ timezone: "Mars/Olympus" }).success,
    ).toBe(false);
    expect(
      jobScheduleUpdateSchema.safeParse({
        cronExpression: "*/5 * * * *",
        timezone: "Europe/Istanbul",
      }).success,
    ).toBe(true);
  });
});

describe("AUTHZ-3: inactive groups and departments", () => {
  it("a PATCH that does not mention isActive leaves it alone", async () => {
    expect(updateGroupSchema.parse({ name: "x" })).toEqual({ name: "x" });
    expect(updateDepartmentSchema.parse({ name: "x" })).toEqual({ name: "x" });

    const group = await createGroup(
      { key: `fx-${randomUUID()}`, name: "G", isActive: false },
      admin.user.id,
    );
    created.groups.push(group.id);
    await updateGroup(
      group.id,
      updateGroupSchema.parse({ name: "G2" }),
      admin.user.id,
    );
    expect(
      (await prisma.group.findUniqueOrThrow({ where: { id: group.id } }))
        .isActive,
    ).toBe(false);

    const dept = await prisma.department.create({
      data: { key: `fx-${randomUUID()}`, name: "D", isActive: false },
    });
    created.departments.push(dept.id);
    await updateDepartment(
      dept.id,
      updateDepartmentSchema.parse({ name: "D2" }),
      admin.user.id,
    );
    expect(
      (await prisma.department.findUniqueOrThrow({ where: { id: dept.id } }))
        .isActive,
    ).toBe(false);
  });

  it("an inactive group grants no role and no restricted-course visibility", async () => {
    const group = await createGroup(
      { key: `fx-${randomUUID()}`, name: "Role group", isActive: true },
      admin.user.id,
    );
    created.groups.push(group.id);
    await setGroupRoles(group.id, ["INSTRUCTOR"], admin.user.id);
    const { user } = await person("PARTICIPANT");
    await prisma.userGroup.create({
      data: { userId: user.id, groupId: group.id },
    });

    const live = await loadAuthorizedUser(user.id);
    expect(live.permissions.has("COURSE_EDIT")).toBe(true);
    expect(live.groupIds.has(group.id)).toBe(true);

    await prisma.group.update({
      where: { id: group.id },
      data: { isActive: false },
    });
    const off = await loadAuthorizedUser(user.id);
    expect(off.permissions.has("COURSE_EDIT")).toBe(false);
    expect(off.groupIds.has(group.id)).toBe(false);
    // ...so a rule that names the group no longer matches this person.
    const where = JSON.stringify(visibleCourseWhere(off));
    expect(where).not.toContain(group.id);
  });

  it("an inactive department stops matching department rules", async () => {
    const dept = await prisma.department.create({
      data: { key: `fx-${randomUUID()}`, name: "Dept", isActive: true },
    });
    created.departments.push(dept.id);
    const { user } = await person("PARTICIPANT", { departmentId: dept.id });
    expect((await loadAuthorizedUser(user.id)).departmentId).toBe(dept.id);
    await prisma.department.update({
      where: { id: dept.id },
      data: { isActive: false },
    });
    expect((await loadAuthorizedUser(user.id)).departmentId).toBeNull();
  });
});

describe("AUTHZ-4: enabling a user", () => {
  it("is judged like disabling: nobody re-enables someone who holds more than they do", async () => {
    const operator = await actorWith("USER_EDIT");
    const target = (await person("ADMIN")).user;
    await prisma.user.update({
      where: { id: target.id },
      data: { status: "DISABLED" },
    });
    await expect(
      setUserEnabled(target.id, true, operator.user.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: target.id } }))
        .status,
    ).toBe("DISABLED");
    await expect(
      setUserEnabled(target.id, true, admin.user.id),
    ).resolves.toBeTruthy();
  });

  it("does not bring back someone the directory sync disabled", async () => {
    const target = (await person("PARTICIPANT")).user;
    await prisma.user.update({
      where: { id: target.id },
      data: { status: "DISABLED", directoryDeactivatedAt: new Date() },
    });
    await expect(
      setUserEnabled(target.id, true, admin.user.id),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("AUTHZ-5: the uploader's shortcut", () => {
  it("lasts only until a lesson uses the video", async () => {
    const teacher = (await person("INSTRUCTOR")).authz;
    const stranger = (await person("INSTRUCTOR")).authz;
    const { lessonId } = await courseWithLesson(teacher);
    // A former instructor: uploaded the video, is no longer on the course.
    const video = await prisma.video.create({
      data: {
        uploaderId: stranger.id,
        status: "READY",
        originalName: "a.mp4",
        originalBytes: BigInt(10),
      },
    });
    expect(await canAccessVideo(stranger, video)).toBe(true); // not attached yet
    await prisma.lesson.update({
      where: { id: lessonId },
      data: { videoId: video.id },
    });
    expect(await canAccessVideo(stranger, video)).toBe(false);
    expect(await canAccessVideo(teacher, video)).toBe(true);
  });
});

describe("AUTHZ-7: the people search", () => {
  it("needs two characters, finds only people who could be added, and is capped", async () => {
    const tag = randomUUID().slice(0, 8);
    const teacher = await person("INSTRUCTOR", { name: `Zq${tag} Hoca` });
    const learner = await person("PARTICIPANT", { name: `Zq${tag} Katılımcı` });
    const found = await searchPeople(`zq${tag}`);
    expect(found.map((p) => p.id)).toContain(teacher.user.id);
    expect(found.map((p) => p.id)).not.toContain(learner.user.id);
    expect(await searchPeople("z")).toEqual([]);
    expect(await searchPeople("  z ")).toEqual([]);
    for (let i = 0; i < 12; i++) {
      await person("INSTRUCTOR", { name: `Cap${tag} ${i}` });
    }
    expect((await searchPeople(`cap${tag}`)).length).toBeLessThanOrEqual(10);
    expect(Object.keys(found[0]).sort()).toEqual([
      "displayName",
      "email",
      "id",
    ]);
  });
});

describe("AUTHZ-8: course ownership", () => {
  it("a co-instructor edits but cannot delete, archive or manage instructors", async () => {
    const owner = await person("INSTRUCTOR");
    const helper = await person("INSTRUCTOR");
    const third = await person("INSTRUCTOR");
    const { courseId } = await courseWithLesson(owner.authz);
    await addInstructor(owner.authz, courseId, helper.user.id);
    await addInstructor(owner.authz, courseId, third.user.id);
    const helperAuthz = await loadAuthorizedUser(helper.user.id);

    await expect(
      deleteOrArchiveCourse(helperAuthz, courseId),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      removeInstructor(helperAuthz, courseId, third.user.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const fourth = await person("INSTRUCTOR");
    await expect(
      addInstructor(helperAuthz, courseId, fourth.user.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // Stepping down is allowed.
    await removeInstructor(helperAuthz, courseId, helper.user.id);

    await expect(deleteOrArchiveCourse(owner.authz, courseId)).resolves.toEqual(
      { result: "DELETED" },
    );
  });

  it("an admin may still manage; only active people who can edit courses can be added", async () => {
    const owner = await person("INSTRUCTOR");
    const { courseId } = await courseWithLesson(owner.authz);
    const learner = await person("PARTICIPANT");
    const gone = await person("INSTRUCTOR", { status: "DISABLED" });
    const good = await person("INSTRUCTOR");
    await expect(
      addInstructor(owner.authz, courseId, learner.user.id),
    ).rejects.toThrow();
    await expect(
      addInstructor(owner.authz, courseId, gone.user.id),
    ).rejects.toThrow();
    await expect(
      addInstructor(admin.authz, courseId, good.user.id),
    ).resolves.toBeTruthy();
    await expect(
      removeInstructor(admin.authz, courseId, good.user.id),
    ).resolves.toBeTruthy();
  });
});

describe("INJ hardening: malformed input and template lookups", () => {
  it("a malformed % sequence does not throw", () => {
    expect(safeDecodeURIComponent("%E0%A4%A")).toBe("%E0%A4%A");
    expect(safeDecodeURIComponent("a%20b")).toBe("a b");
  });

  it("{{constructor}} and other inherited names stay unrendered", () => {
    const out = renderTemplate(
      {
        subjectTemplate: "{{toString}} {{name}}",
        bodyTemplate: "{{constructor}} {{__proto__}} {{name}}",
        isHtml: false,
      },
      { name: "Ada" },
    );
    expect(out.subject).toBe("{{toString}} Ada");
    expect(out.body).toBe("{{constructor}} {{__proto__}} Ada");
  });
});
