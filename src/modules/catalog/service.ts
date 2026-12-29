/**
 * Courses, versions, outline (sections and lessons), instructors, categories.
 * Every mutation: resource-level authorization → transaction → audit entry.
 *
 * Content can only change while the version is a draft (or has been sent
 * back with changes requested). A published version is immutable; the
 * publish workflow that opens a new draft is the course-versions phase.
 */
import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { ConflictError, NotFoundError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import {
  assert,
  can,
  type AuthorizedUser,
  ForbiddenError,
  loadAuthorizedUser,
  userHasPermissionWhere,
} from "@/modules/authorization";
import type {
  CategoryInput,
  UpdateCategoryInput,
  CreateCourseInput,
  CreateLessonInput,
  OutlineInput,
  SectionInput,
  UpdateCourseInput,
  UpdateLessonInput,
  UpdateVersionInput,
} from "./validation";
import type {
  CategoryDto,
  CourseDetailDto,
  CourseSummaryDto,
  CourseVersionDto,
  SectionDto,
} from "./types";

export const EDITABLE: ReadonlySet<CourseVersionDto["status"]> = new Set([
  "DRAFT",
  "CHANGES_REQUESTED",
]);

export type Tx = Prisma.TransactionClient;

// ---------------------------------------------------------------- loading

const courseInclude = {
  owner: { select: { id: true, displayName: true, email: true } },
  instructors: {
    include: { user: { select: { id: true, displayName: true, email: true } } },
  },
  category: { select: { name: true } },
} satisfies Prisma.CourseInclude;

export async function currentVersion(db: Tx | typeof prisma, courseId: string) {
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: { currentVersionId: true },
  });
  if (!course?.currentVersionId) throw new NotFoundError();
  return db.courseVersion.findUniqueOrThrow({
    where: { id: course.currentVersionId },
    include: {
      rules: true,
      sections: {
        orderBy: { position: "asc" },
        include: {
          quiz: {
            select: {
              id: true,
              passRate: true,
              maxAttempts: true,
              _count: { select: { questions: true } },
            },
          },
          lessons: {
            orderBy: { position: "asc" },
            include: {
              video: {
                select: {
                  id: true,
                  status: true,
                  progressPercent: true,
                  durationSec: true,
                  originalName: true,
                  error: true,
                },
              },
            },
          },
        },
      },
    },
  });
}

/** Loads the course's ownership facts and asserts the permission against them. */
export async function authorizeCourse(
  authz: AuthorizedUser,
  permission: "COURSE_VIEW" | "COURSE_EDIT" | "COURSE_DELETE",
  courseId: string,
) {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: {
      id: true,
      ownerId: true,
      status: true,
      instructors: { select: { userId: true } },
    },
  });
  if (!course) throw new NotFoundError();
  assert(authz, permission, {
    kind: "course",
    ownerId: course.ownerId,
    instructorIds: course.instructors.map((i) => i.userId),
  });
  return course;
}

/**
 * Serializes everything that changes a course's content or status: the course
 * row lock is the one the workflow transitions take, so an edit and a publish
 * can never interleave.
 */
export async function lockCourse(tx: Tx, courseId: string) {
  await tx.$queryRaw`SELECT id FROM "Course" WHERE id = ${courseId}::uuid FOR UPDATE`;
}

/** Locks the course, then loads its current version and refuses when that version is no longer editable. */
export async function loadEditableVersion(tx: Tx, courseId: string) {
  await lockCourse(tx, courseId);
  const version = await currentVersion(tx, courseId);
  if (!EDITABLE.has(version.status)) {
    throw new ConflictError(
      "Yayındaki veya incelemedeki sürüm değiştirilemez. Düzenlemek için yeni bir taslak sürüm açın.",
    );
  }
  return version;
}

async function ruleLabels(
  rules: { kind: "DEPARTMENT" | "GROUP"; targetId: string }[],
) {
  const deptIds = rules
    .filter((r) => r.kind === "DEPARTMENT")
    .map((r) => r.targetId);
  const groupIds = rules
    .filter((r) => r.kind === "GROUP")
    .map((r) => r.targetId);
  const [depts, groups] = await Promise.all([
    prisma.department.findMany({
      where: { id: { in: deptIds } },
      select: { id: true, name: true },
    }),
    prisma.group.findMany({
      where: { id: { in: groupIds } },
      select: { id: true, name: true },
    }),
  ]);
  const names = new Map([...depts, ...groups].map((x) => [x.id, x.name]));
  return rules.map((r) => ({
    kind: r.kind,
    targetId: r.targetId,
    label: names.get(r.targetId) ?? "(silinmiş)",
  }));
}

function toSections(
  sections: Awaited<ReturnType<typeof currentVersion>>["sections"],
): SectionDto[] {
  return sections.map((s) => ({
    id: s.id,
    position: s.position,
    title: s.title,
    quiz: s.quiz
      ? {
          id: s.quiz.id,
          questionCount: s.quiz._count.questions,
          passRate: s.quiz.passRate,
          maxAttempts: s.quiz.maxAttempts,
        }
      : null,
    lessons: s.lessons.map((l) => ({
      id: l.id,
      video: l.video,
      lessonKey: l.lessonKey,
      position: l.position,
      title: l.title,
      description: l.description,
      kind: l.kind,
    })),
  }));
}

export async function getCourse(
  authz: AuthorizedUser,
  courseId: string,
): Promise<CourseDetailDto> {
  await authorizeCourse(authz, "COURSE_VIEW", courseId);
  return buildDetail(courseId);
}

export async function buildDetail(courseId: string): Promise<CourseDetailDto> {
  const course = await prisma.course.findUniqueOrThrow({
    where: { id: courseId },
    include: courseInclude,
  });
  const version = await currentVersion(prisma, courseId);
  const everPublished = await prisma.courseVersion.count({
    where: { courseId, status: { in: ["PUBLISHED", "ARCHIVED"] } },
  });
  return {
    id: course.id,
    status: course.status,
    categoryId: course.categoryId,
    owner: course.owner,
    instructors: course.instructors.map((i) => i.user),
    version: {
      id: version.id,
      number: version.number,
      status: version.status,
      title: version.title,
      description: version.description,
      outcomes: (version.outcomes as string[]) ?? [],
      level: version.level,
      passRate: version.passRate,
      restricted: version.restricted,
      rules: await ruleLabels(version.rules),
    },
    sections: toSections(version.sections),
    editable: EDITABLE.has(version.status),
    deletable: everPublished === 0,
  };
}

// ------------------------------------------------------------------ lists

export async function listCourses(
  authz: AuthorizedUser,
): Promise<CourseSummaryDto[]> {
  const all =
    authz.permissions.has("COURSE_MANAGE_ALL") ||
    authz.permissions.has("COURSE_REVIEW");
  const courses = await prisma.course.findMany({
    where: all
      ? {}
      : {
          OR: [
            { ownerId: authz.id },
            { instructors: { some: { userId: authz.id } } },
          ],
        },
    include: {
      owner: { select: { displayName: true } },
      category: { select: { name: true } },
      instructors: { select: { userId: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
  const versionIds = courses
    .map((c) => c.currentVersionId)
    .filter((v): v is string => !!v);
  const versions = await prisma.courseVersion.findMany({
    where: { id: { in: versionIds } },
    include: {
      sections: { include: { _count: { select: { lessons: true } } } },
    },
  });
  const byId = new Map(versions.map((v) => [v.id, v]));
  return courses.flatMap((c) => {
    const v = c.currentVersionId ? byId.get(c.currentVersionId) : undefined;
    if (!v) return [];
    return [
      {
        id: c.id,
        title: v.title,
        status: c.status,
        versionStatus: v.status,
        categoryName: c.category?.name ?? null,
        ownerName: c.owner.displayName,
        sectionCount: v.sections.length,
        lessonCount: v.sections.reduce((n, s) => n + s._count.lessons, 0),
        updatedAt: c.updatedAt.toISOString(),
        // What the row's buttons may offer; the endpoints check again.
        canEdit: can(authz, "COURSE_EDIT", resourceOf(c)),
        canDelete: can(authz, "COURSE_DELETE", resourceOf(c)),
      },
    ];
  });
}

function resourceOf(c: { ownerId: string; instructors: { userId: string }[] }) {
  return {
    kind: "course" as const,
    ownerId: c.ownerId,
    instructorIds: c.instructors.map((i) => i.userId),
  };
}

// ----------------------------------------------------------------- course

export async function createCourse(
  authz: AuthorizedUser,
  input: CreateCourseInput,
): Promise<CourseDetailDto> {
  assert(authz, "COURSE_EDIT");
  if (input.categoryId) {
    const category = await prisma.category.findUnique({
      where: { id: input.categoryId },
    });
    if (!category) throw new NotFoundError("Kategori bulunamadı.");
  }
  const id = await prisma.$transaction(async (tx) => {
    const course = await tx.course.create({
      data: { ownerId: authz.id, categoryId: input.categoryId ?? null },
    });
    const version = await tx.courseVersion.create({
      data: { courseId: course.id, number: 1, title: input.title },
    });
    await tx.course.update({
      where: { id: course.id },
      data: { currentVersionId: version.id },
    });
    await tx.courseInstructor.create({
      data: { courseId: course.id, userId: authz.id },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "COURSE_CREATED",
        entityType: "Course",
        entityId: course.id,
        metadata: { title: input.title },
      },
      tx,
    );
    return course.id;
  });
  return buildDetail(id);
}

export async function updateCourse(
  authz: AuthorizedUser,
  courseId: string,
  input: UpdateCourseInput,
): Promise<CourseDetailDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  if (input.categoryId) {
    const category = await prisma.category.findUnique({
      where: { id: input.categoryId },
    });
    if (!category) throw new NotFoundError("Kategori bulunamadı.");
  }
  await prisma.$transaction(async (tx) => {
    await tx.course.update({
      where: { id: courseId },
      data: { categoryId: input.categoryId },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "COURSE_UPDATED",
        entityType: "Course",
        entityId: courseId,
        metadata: { categoryId: input.categoryId },
      },
      tx,
    );
  });
  return buildDetail(courseId);
}

/** Never-published courses can be deleted; anything with history is archived instead (certificates and reports depend on it). */
export async function deleteOrArchiveCourse(
  authz: AuthorizedUser,
  courseId: string,
): Promise<{ result: "DELETED" | "ARCHIVED" }> {
  // Only the owner (or COURSE_MANAGE_ALL) discards a course; `can` enforces it for COURSE_DELETE.
  await authorizeCourse(authz, "COURSE_DELETE", courseId);
  return prisma.$transaction(async (tx) => {
    await lockCourse(tx, courseId);
    const published = await tx.courseVersion.count({
      where: { courseId, status: { in: ["PUBLISHED", "ARCHIVED"] } },
    });
    if (published === 0) {
      await tx.course.update({
        where: { id: courseId },
        data: { currentVersionId: null },
      });
      await tx.course.delete({ where: { id: courseId } });
      await writeAudit(
        {
          actorId: authz.id,
          action: "COURSE_DELETED",
          entityType: "Course",
          entityId: courseId,
        },
        tx,
      );
      return { result: "DELETED" as const };
    }
    await tx.course.update({
      where: { id: courseId },
      data: { status: "ARCHIVED" },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "COURSE_ARCHIVED",
        entityType: "Course",
        entityId: courseId,
      },
      tx,
    );
    return { result: "ARCHIVED" as const };
  });
}

// ---------------------------------------------------------------- version

export async function updateVersion(
  authz: AuthorizedUser,
  courseId: string,
  input: UpdateVersionInput,
): Promise<CourseDetailDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  await prisma.$transaction(async (tx) => {
    const version = await loadEditableVersion(tx, courseId);
    await tx.courseVersion.update({
      where: { id: version.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.outcomes !== undefined ? { outcomes: input.outcomes } : {}),
        ...(input.level !== undefined ? { level: input.level } : {}),
        ...(input.passRate !== undefined ? { passRate: input.passRate } : {}),
        ...(input.restricted !== undefined
          ? { restricted: input.restricted }
          : {}),
      },
    });
    if (input.rules !== undefined) {
      await tx.courseVisibilityRule.deleteMany({
        where: { versionId: version.id },
      });
      if (input.rules.length) {
        await tx.courseVisibilityRule.createMany({
          data: input.rules.map((r) => ({
            versionId: version.id,
            kind: r.kind,
            targetId: r.targetId,
          })),
          skipDuplicates: true,
        });
      }
    }
    await tx.course.update({
      where: { id: courseId },
      data: { updatedAt: new Date() },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "COURSE_VERSION_UPDATED",
        entityType: "CourseVersion",
        entityId: version.id,
        metadata: { fields: Object.keys(input) },
      },
      tx,
    );
  });
  return buildDetail(courseId);
}

// ---------------------------------------------------------------- outline

async function touch(tx: Tx, courseId: string) {
  await tx.course.update({
    where: { id: courseId },
    data: { updatedAt: new Date() },
  });
}

export async function addSection(
  authz: AuthorizedUser,
  courseId: string,
  input: SectionInput,
): Promise<CourseDetailDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  await prisma.$transaction(async (tx) => {
    const version = await loadEditableVersion(tx, courseId);
    const section = await tx.section.create({
      data: {
        versionId: version.id,
        position: version.sections.length,
        title: input.title,
      },
    });
    await touch(tx, courseId);
    await writeAudit(
      {
        actorId: authz.id,
        action: "SECTION_ADDED",
        entityType: "Section",
        entityId: section.id,
      },
      tx,
    );
  });
  return buildDetail(courseId);
}

async function sectionOf(tx: Tx, courseId: string, sectionId: string) {
  const version = await loadEditableVersion(tx, courseId);
  const section = version.sections.find((s) => s.id === sectionId);
  if (!section) throw new NotFoundError("Bölüm bulunamadı.");
  return { version, section };
}

export async function renameSection(
  authz: AuthorizedUser,
  courseId: string,
  sectionId: string,
  input: SectionInput,
): Promise<CourseDetailDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  await prisma.$transaction(async (tx) => {
    await sectionOf(tx, courseId, sectionId);
    await tx.section.update({
      where: { id: sectionId },
      data: { title: input.title },
    });
    await touch(tx, courseId);
    await writeAudit(
      {
        actorId: authz.id,
        action: "SECTION_RENAMED",
        entityType: "Section",
        entityId: sectionId,
      },
      tx,
    );
  });
  return buildDetail(courseId);
}

export async function deleteSection(
  authz: AuthorizedUser,
  courseId: string,
  sectionId: string,
): Promise<CourseDetailDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  await prisma.$transaction(async (tx) => {
    const { version } = await sectionOf(tx, courseId, sectionId);
    await tx.section.delete({ where: { id: sectionId } });
    const rest = version.sections.filter((s) => s.id !== sectionId);
    for (const [position, s] of rest.entries()) {
      await tx.section.update({ where: { id: s.id }, data: { position } });
    }
    await touch(tx, courseId);
    await writeAudit(
      {
        actorId: authz.id,
        action: "SECTION_DELETED",
        entityType: "Section",
        entityId: sectionId,
      },
      tx,
    );
  });
  return buildDetail(courseId);
}

export async function addLesson(
  authz: AuthorizedUser,
  courseId: string,
  sectionId: string,
  input: CreateLessonInput,
): Promise<CourseDetailDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  await prisma.$transaction(async (tx) => {
    const { section } = await sectionOf(tx, courseId, sectionId);
    const lesson = await tx.lesson.create({
      data: {
        sectionId,
        lessonKey: randomUUID(),
        position: section.lessons.length,
        title: input.title,
        description: input.description ?? "",
      },
    });
    await touch(tx, courseId);
    await writeAudit(
      {
        actorId: authz.id,
        action: "LESSON_ADDED",
        entityType: "Lesson",
        entityId: lesson.id,
      },
      tx,
    );
  });
  return buildDetail(courseId);
}

async function lessonOf(tx: Tx, courseId: string, lessonId: string) {
  const version = await loadEditableVersion(tx, courseId);
  for (const section of version.sections) {
    const lesson = section.lessons.find((l) => l.id === lessonId);
    if (lesson) return { version, section, lesson };
  }
  throw new NotFoundError("Ders bulunamadı.");
}

export async function updateLesson(
  authz: AuthorizedUser,
  courseId: string,
  lessonId: string,
  input: UpdateLessonInput,
): Promise<CourseDetailDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  await prisma.$transaction(async (tx) => {
    await lessonOf(tx, courseId, lessonId);
    await tx.lesson.update({
      where: { id: lessonId },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
      },
    });
    await touch(tx, courseId);
    await writeAudit(
      {
        actorId: authz.id,
        action: "LESSON_UPDATED",
        entityType: "Lesson",
        entityId: lessonId,
      },
      tx,
    );
  });
  return buildDetail(courseId);
}

export async function deleteLesson(
  authz: AuthorizedUser,
  courseId: string,
  lessonId: string,
): Promise<CourseDetailDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  await prisma.$transaction(async (tx) => {
    const { section } = await lessonOf(tx, courseId, lessonId);
    await tx.lesson.delete({ where: { id: lessonId } });
    const rest = section.lessons.filter((l) => l.id !== lessonId);
    for (const [position, l] of rest.entries()) {
      await tx.lesson.update({ where: { id: l.id }, data: { position } });
    }
    await touch(tx, courseId);
    await writeAudit(
      {
        actorId: authz.id,
        action: "LESSON_DELETED",
        entityType: "Lesson",
        entityId: lessonId,
      },
      tx,
    );
  });
  return buildDetail(courseId);
}

/**
 * Applies a complete new order: which sections in which order, and which
 * lessons in each (so a lesson can move between sections). The request must
 * name every section and lesson of the version exactly once, so a stale
 * client cannot silently drop or duplicate content.
 */
export async function reorderOutline(
  authz: AuthorizedUser,
  courseId: string,
  input: OutlineInput,
): Promise<CourseDetailDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  await prisma.$transaction(async (tx) => {
    const version = await loadEditableVersion(tx, courseId);
    const sectionIds = version.sections.map((s) => s.id).sort();
    const lessonIds = version.sections
      .flatMap((s) => s.lessons.map((l) => l.id))
      .sort();
    const sentSections = input.sections.map((s) => s.id).sort();
    const sentLessons = input.sections.flatMap((s) => s.lessonIds).sort();
    const same = (a: string[], b: string[]) =>
      a.length === b.length && a.every((v, i) => v === b[i]);
    if (!same(sectionIds, sentSections) || !same(lessonIds, sentLessons)) {
      throw new ConflictError(
        "Müfredat güncel değil. Sayfayı yenileyip tekrar deneyin.",
      );
    }
    for (const [position, section] of input.sections.entries()) {
      await tx.section.update({
        where: { id: section.id },
        data: { position },
      });
      for (const [lessonPosition, lessonId] of section.lessonIds.entries()) {
        await tx.lesson.update({
          where: { id: lessonId },
          data: { sectionId: section.id, position: lessonPosition },
        });
      }
    }
    await touch(tx, courseId);
    await writeAudit(
      {
        actorId: authz.id,
        action: "OUTLINE_REORDERED",
        entityType: "CourseVersion",
        entityId: version.id,
      },
      tx,
    );
  });
  return buildDetail(courseId);
}

// ------------------------------------------------------------ instructors

/** Instructor management belongs to the course's owner (or COURSE_MANAGE_ALL), not to every co-instructor. */
function assertOwnerOrManager(
  authz: AuthorizedUser,
  course: { ownerId: string },
) {
  if (
    course.ownerId !== authz.id &&
    !authz.permissions.has("COURSE_MANAGE_ALL")
  ) {
    throw new ForbiddenError("COURSE_MANAGE_ALL");
  }
}

export async function addInstructor(
  authz: AuthorizedUser,
  courseId: string,
  userId: string,
): Promise<CourseDetailDto> {
  const course = await authorizeCourse(authz, "COURSE_EDIT", courseId);
  assertOwnerOrManager(authz, course);
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.status !== "ACTIVE" || user.deletedAt)
    throw new NotFoundError("Kullanıcı bulunamadı.");
  // Someone who cannot edit courses would be listed as an instructor without being able to teach; refuse.
  if (!(await loadAuthorizedUser(userId)).permissions.has("COURSE_EDIT"))
    throw new NotFoundError("Kullanıcı bulunamadı.");
  await prisma.$transaction(async (tx) => {
    await tx.courseInstructor.upsert({
      where: { courseId_userId: { courseId, userId } },
      create: { courseId, userId },
      update: {},
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "COURSE_INSTRUCTOR_ADDED",
        entityType: "Course",
        entityId: courseId,
        metadata: { userId },
      },
      tx,
    );
  });
  return buildDetail(courseId);
}

export async function removeInstructor(
  authz: AuthorizedUser,
  courseId: string,
  userId: string,
): Promise<CourseDetailDto> {
  const course = await authorizeCourse(authz, "COURSE_EDIT", courseId);
  // A co-instructor may step down themselves; removing anyone else is the owner's call.
  if (userId !== authz.id) assertOwnerOrManager(authz, course);
  if (course.ownerId === userId) {
    throw new ConflictError("Kursun sahibi eğitmenlikten çıkarılamaz.");
  }
  await prisma.$transaction(async (tx) => {
    await tx.courseInstructor.deleteMany({ where: { courseId, userId } });
    await writeAudit(
      {
        actorId: authz.id,
        action: "COURSE_INSTRUCTOR_REMOVED",
        entityType: "Course",
        entityId: courseId,
        metadata: { userId },
      },
      tx,
    );
  });
  return buildDetail(courseId);
}

// ------------------------------------------------------------- categories

function slug(name: string): string {
  return (
    name
      .toLocaleLowerCase("tr")
      .replace(/ı/g, "i")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "kategori"
  );
}

type CategoryRow = {
  id: string;
  key: string;
  name: string;
  position: number;
  _count: { courses: number };
};

function toCategoryDto(row: CategoryRow): CategoryDto {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    position: row.position,
    courseCount: row._count.courses,
  };
}

const CATEGORY_INCLUDE = { _count: { select: { courses: true } } } as const;

export async function listCategories(): Promise<CategoryDto[]> {
  const rows = await prisma.category.findMany({
    include: CATEGORY_INCLUDE,
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });
  return rows.map(toCategoryDto);
}

function assertCategoryManager(authz: AuthorizedUser) {
  if (!authz.permissions.has("COURSE_MANAGE_ALL"))
    throw new ForbiddenError("COURSE_MANAGE_ALL");
}

export async function createCategory(
  authz: AuthorizedUser,
  input: CategoryInput,
): Promise<CategoryDto> {
  assertCategoryManager(authz);
  const key = slug(input.name);
  const existing = await prisma.category.findUnique({ where: { key } });
  if (existing) throw new ConflictError("Bu isimde bir kategori zaten var.");
  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.category.create({
      data: { key, name: input.name, position: input.position ?? 0 },
      include: CATEGORY_INCLUDE,
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "CATEGORY_CREATED",
        entityType: "Category",
        entityId: row.id,
      },
      tx,
    );
    return row;
  });
  return toCategoryDto(created);
}

/** Renames and/or reorders a category. Its key (and so every link to it) stays as it was. */
export async function updateCategory(
  authz: AuthorizedUser,
  id: string,
  input: UpdateCategoryInput,
): Promise<CategoryDto> {
  assertCategoryManager(authz);
  const existing = await prisma.category.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError();
  if (input.name !== undefined && input.name !== existing.name) {
    const clash = await prisma.category.findFirst({
      where: {
        id: { not: id },
        OR: [
          { key: slug(input.name) },
          { name: { equals: input.name, mode: "insensitive" } },
        ],
      },
    });
    if (clash) throw new ConflictError("Bu isimde bir kategori zaten var.");
  }
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.category.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
      },
      include: CATEGORY_INCLUDE,
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "CATEGORY_UPDATED",
        entityType: "Category",
        entityId: id,
        metadata: { before: existing.name, after: row.name },
      },
      tx,
    );
    return row;
  });
  return toCategoryDto(updated);
}

/** Only an empty category can go: courses must not silently lose theirs. */
export async function deleteCategory(
  authz: AuthorizedUser,
  id: string,
): Promise<void> {
  assertCategoryManager(authz);
  const existing = await prisma.category.findUnique({
    where: { id },
    include: CATEGORY_INCLUDE,
  });
  if (!existing) throw new NotFoundError();
  if (existing._count.courses > 0)
    throw new ConflictError(
      "Bu kategoride kurslar var; önce kursların kategorisini değiştirin.",
    );
  await prisma.$transaction(async (tx) => {
    await tx.category.delete({ where: { id } });
    await writeAudit(
      {
        actorId: authz.id,
        action: "CATEGORY_DELETED",
        entityType: "Category",
        entityId: id,
        metadata: { name: existing.name },
      },
      tx,
    );
  });
}

// ---------------------------------------------------------------- options

export interface CourseOptionsDto {
  categories: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  groups: { id: string; name: string }[];
}

/** What the course builder's pickers need; open to anyone who can edit courses (they hold no user-admin rights). */
export async function listCourseOptions(): Promise<CourseOptionsDto> {
  const [categories, departments, groups] = await Promise.all([
    prisma.category.findMany({
      select: { id: true, name: true },
      orderBy: [{ position: "asc" }, { name: "asc" }],
    }),
    prisma.department.findMany({
      where: { isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.group.findMany({
      where: { isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  return { categories, departments, groups };
}

/** Longest answer a people search gives; the picker needs a handful, not a directory. */
const PEOPLE_SEARCH_LIMIT = 10;

/**
 * Minimal people search for picking a co-instructor. Only people who could be added (active, holding
 * COURSE_EDIT) are found, and only by a search term of two or more characters, so the route cannot be
 * used to walk the directory. Returns nothing beyond id, name and e-mail.
 */
export async function searchPeople(
  q: string,
): Promise<{ id: string; displayName: string; email: string }[]> {
  const term = q.trim();
  if (term.length < 2) return [];
  return prisma.user.findMany({
    where: {
      status: "ACTIVE",
      deletedAt: null,
      AND: [
        userHasPermissionWhere("COURSE_EDIT"),
        {
          OR: [
            { displayName: { contains: term, mode: "insensitive" } },
            { email: { contains: term, mode: "insensitive" } },
          ],
        },
      ],
    },
    select: { id: true, displayName: true, email: true },
    orderBy: { displayName: "asc" },
    take: PEOPLE_SEARCH_LIMIT,
  });
}

// ------------------------------------------------- lessons seen from media

/**
 * Resolves a lesson to its course and asserts the caller may edit it, and
 * that the lesson belongs to the course's current, still-editable version.
 * The media module uses this before accepting an upload for a lesson.
 *
 * Given a transaction, it also takes the course lock and judges the version
 * under it, so the caller's write in the same transaction cannot land on a
 * version a concurrent transition has just locked.
 */
export async function authorizeLessonEdit(
  authz: AuthorizedUser,
  lessonId: string,
  tx?: Tx,
): Promise<{ courseId: string; versionId: string }> {
  const db = tx ?? prisma;
  const lesson = await db.lesson.findUnique({
    where: { id: lessonId },
    select: { section: { select: { versionId: true } } },
  });
  if (!lesson) throw new NotFoundError("Ders bulunamadı.");
  const found = await db.courseVersion.findUnique({
    where: { id: lesson.section.versionId },
    select: { courseId: true },
  });
  if (!found) throw new NotFoundError();
  await authorizeCourse(authz, "COURSE_EDIT", found.courseId);
  if (tx) await lockCourse(tx, found.courseId);
  const version = await db.courseVersion.findUnique({
    where: { id: lesson.section.versionId },
    select: { id: true, courseId: true, status: true },
  });
  if (!version) throw new NotFoundError();
  const course = await db.course.findUnique({
    where: { id: version.courseId },
    select: { currentVersionId: true },
  });
  if (
    course?.currentVersionId !== version.id ||
    !EDITABLE.has(version.status)
  ) {
    throw new ConflictError(
      "Bu dersin sürümü değiştirilemez. Düzenlemek için yeni bir taslak sürüm açın.",
    );
  }
  return { courseId: version.courseId, versionId: version.id };
}

/** The courses (as authorization facts) that reference a video, for access checks. */
export async function coursesUsingVideo(
  videoId: string,
  db: Tx | typeof prisma = prisma,
) {
  const lessons = await db.lesson.findMany({
    where: { videoId },
    select: {
      section: {
        select: {
          version: {
            select: {
              courseId: true,
              course: {
                select: {
                  ownerId: true,
                  instructors: { select: { userId: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  return lessons.map((l) => ({
    courseId: l.section.version.courseId,
    ownerId: l.section.version.course.ownerId,
    instructorIds: l.section.version.course.instructors.map((i) => i.userId),
  }));
}

/**
 * True when a lesson of a version that can no longer be edited (in review,
 * approved, published, archived) uses the video. Drafts reuse their
 * predecessor's video, so a change to the video's files would otherwise reach
 * published content without going through review.
 */
export async function videoUsedByLockedVersion(
  videoId: string,
  db: Tx | typeof prisma = prisma,
): Promise<boolean> {
  const locked = await db.lesson.count({
    where: {
      videoId,
      section: { version: { status: { notIn: [...EDITABLE] } } },
    },
  });
  return locked > 0;
}

/** Detaches a lesson's video (the file is removed later by the orphan cleanup job). */
export async function removeLessonVideo(
  authz: AuthorizedUser,
  courseId: string,
  lessonId: string,
): Promise<CourseDetailDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  await prisma.$transaction(async (tx) => {
    await lessonOf(tx, courseId, lessonId);
    await tx.lesson.update({
      where: { id: lessonId },
      data: { videoId: null },
    });
    await touch(tx, courseId);
    await writeAudit(
      {
        actorId: authz.id,
        action: "LESSON_VIDEO_REMOVED",
        entityType: "Lesson",
        entityId: lessonId,
      },
      tx,
    );
  });
  return buildDetail(courseId);
}
