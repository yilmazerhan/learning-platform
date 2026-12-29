import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  loadAuthorizedUser,
  type AuthorizedUser,
} from "@/modules/authorization";
import { saveQuiz } from "@/modules/assessments";
import {
  addLesson,
  addSection,
  createCourse,
  getCourse,
  transitionVersion,
  updateVersion,
} from "@/modules/catalog";

export const created = {
  users: [] as string[],
  courses: [] as string[],
  groups: [] as string[],
  departments: [] as string[],
};

export async function person(
  roleKey: "ADMIN" | "INSTRUCTOR" | "PARTICIPANT",
  extra: {
    status?: "ACTIVE" | "DISABLED";
    departmentId?: string;
    name?: string;
  } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `learn-${randomUUID()}@editortest.local`,
      displayName: extra.name ?? `L ${roleKey}`,
      firstName: "L",
      lastName: roleKey,
      authProvider: "LOCAL",
      passwordHash: "argon2id$fake$hash$for$testing",
      status: extra.status ?? "ACTIVE",
      departmentId: extra.departmentId,
    },
  });
  created.users.push(user.id);
  const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  return { user, authz: await loadAuthorizedUser(user.id) };
}

/** A quiz with `count` single-choice questions; the first choice of each is right. */
export async function addQuiz(
  authz: AuthorizedUser,
  courseId: string,
  sectionId: string,
  opts: {
    count?: number;
    passRate?: number | null;
    maxAttempts?: number | null;
  } = {},
) {
  return saveQuiz(authz, courseId, sectionId, {
    passRate: opts.passRate ?? null,
    ...(opts.maxAttempts === undefined
      ? {}
      : { maxAttempts: opts.maxAttempts }),
    shuffleQuestions: false,
    shuffleChoices: false,
    questions: Array.from({ length: opts.count ?? 2 }, (_, i) => ({
      kind: "SINGLE" as const,
      text: `Soru ${i + 1}`,
      choices: [
        { text: "Doğru şık", isCorrect: true },
        { text: "Yanlış şık", isCorrect: false },
      ],
    })),
  });
}

export async function attachReadyVideo(
  uploaderId: string,
  lessonId: string,
  durationSec = 90,
) {
  const video = await prisma.video.create({
    data: {
      uploaderId,
      status: "READY",
      originalName: "a.mp4",
      originalBytes: BigInt(1000),
      durationSec,
      progressPercent: 100,
    },
  });
  await prisma.lesson.update({
    where: { id: lessonId },
    data: { videoId: video.id },
  });
  return video.id;
}

/** A published course (review off) with one section and one READY-video lesson. */
export async function publishedCourse(
  teacher: AuthorizedUser,
  title: string,
  opts: {
    description?: string;
    lessonTitle?: string;
    outcomes?: string[];
    level?: "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
    categoryId?: string;
    /** Lessons per section, e.g. [2, 1]; default one section with one lesson. */
    outline?: number[];
    lessonDurationSec?: number;
    /** Give every section a quiz (default true). */
    quiz?: boolean;
    quizPassRate?: number | null;
    quizMaxAttempts?: number | null;
    /** Who writes the quizzes (default: the teacher). Setting an attempt limit needs an admin. */
    quizAuthz?: AuthorizedUser;
    rules?: { kind: "DEPARTMENT" | "GROUP"; targetId: string }[];
  } = {},
) {
  config.COURSE_REVIEW_REQUIRED = false;
  let course = await createCourse(teacher, {
    title,
    categoryId: opts.categoryId,
  });
  created.courses.push(course.id);
  let videoId = "";
  for (const [i, lessonCount] of (opts.outline ?? [1]).entries()) {
    course = await addSection(teacher, course.id, { title: `Bölüm ${i + 1}` });
    for (let j = 0; j < lessonCount; j++) {
      course = await addLesson(teacher, course.id, course.sections[i].id, {
        title:
          i === 0 && j === 0
            ? (opts.lessonTitle ?? "Ders 1")
            : `Ders ${i + 1}.${j + 1}`,
      });
      const id = await attachReadyVideo(
        teacher.id,
        course.sections[i].lessons[j].id,
        opts.lessonDurationSec ?? 90,
      );
      videoId ||= id;
    }
    if (opts.quiz !== false) {
      await addQuiz(
        opts.quizAuthz ?? teacher,
        course.id,
        course.sections[i].id,
        {
          passRate: opts.quizPassRate,
          maxAttempts: opts.quizMaxAttempts,
        },
      );
    }
  }
  await updateVersion(teacher, course.id, {
    description: opts.description ?? "",
    outcomes: opts.outcomes ?? [],
    level: opts.level ?? "BEGINNER",
    ...(opts.rules ? { restricted: true, rules: opts.rules } : {}),
  });
  course = await getCourse(teacher, course.id);
  await transitionVersion(teacher, course.id, {
    action: "PUBLISH",
    versionId: course.version.id,
  });
  return { ...(await getCourse(teacher, course.id)), videoId };
}

export async function cleanup() {
  await prisma.course.updateMany({
    where: { id: { in: created.courses } },
    data: { currentVersionId: null, publishedVersionId: null },
  });
  await prisma.enrollment.deleteMany({
    where: { courseId: { in: created.courses } },
  });
  await prisma.course.deleteMany({ where: { id: { in: created.courses } } });
  await prisma.video.deleteMany({
    where: { uploaderId: { in: created.users } },
  });
  await prisma.emailLog.deleteMany({
    where: { toAddress: { endsWith: "@editortest.local" } },
  });
  await prisma.group.deleteMany({ where: { id: { in: created.groups } } });
  await prisma.department.deleteMany({
    where: { id: { in: created.departments } },
  });
  await prisma.user.deleteMany({ where: { id: { in: created.users } } });
}
