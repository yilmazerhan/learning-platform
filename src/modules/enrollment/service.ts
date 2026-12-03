/**
 * Enrollment and assignment. Enrolling binds a person to the version that is
 * live at that moment; later versions do not move them. Every mutation:
 * authorize → transaction → audit entry, with the notification written in
 * the same transaction.
 */
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  ConflictError,
  NotFoundError,
  NotReadyError,
} from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import { assert, type AuthorizedUser } from "@/modules/authorization";
import { writeNotification } from "@/modules/notifications";
import { progressPercents } from "@/modules/progress";
import type {
  AssigneeSearchDto,
  AssignmentRowDto,
  AssignResultDto,
  EnrollmentDto,
  HomeFeedDto,
} from "./types";
import type { AssignInput } from "./validation";
import { visibleCourseWhere } from "./visibility";

const enrollmentInclude = {
  course: { select: { id: true } },
  version: { select: { number: true, title: true } },
  assignedBy: { select: { displayName: true } },
} satisfies Prisma.EnrollmentInclude;

type EnrollmentRow = Prisma.EnrollmentGetPayload<{
  include: typeof enrollmentInclude;
}>;

function toDto(
  row: EnrollmentRow,
  now = new Date(),
  progressPercent = 0,
): EnrollmentDto {
  return {
    id: row.id,
    courseId: row.courseId,
    courseTitle: row.version.title,
    versionNumber: row.version.number,
    progressPercent,
    source: row.source,
    status: row.status,
    dueAt: row.dueAt?.toISOString() ?? null,
    overdue: row.status === "ACTIVE" && row.dueAt !== null && row.dueAt < now,
    assignedByName: row.assignedBy?.displayName ?? null,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

export function courseUrl(courseId: string): string {
  return `${config.APP_URL}/catalog/${courseId}`;
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("tr-TR", {
    dateStyle: "long",
    timeZone: config.APP_TIMEZONE,
  }).format(date);
}

/** The version a new enrollment binds to, or null when the course is not open for enrollment. */
async function liveVersion(courseId: string) {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: { status: true, publishedVersionId: true },
  });
  if (!course || course.status !== "ACTIVE" || !course.publishedVersionId)
    return null;
  return prisma.courseVersion.findUniqueOrThrow({
    where: { id: course.publishedVersionId },
    select: { id: true, title: true },
  });
}

// ------------------------------------------------------------ self enrol

/** A person joins a course they can see. Joining twice returns the existing enrollment. */
export async function enroll(
  authz: AuthorizedUser,
  courseId: string,
): Promise<EnrollmentDto> {
  const visible = await prisma.course.findFirst({
    where: { id: courseId, ...visibleCourseWhere(authz) },
    select: { id: true },
  });
  // A course the person may not see is the same 404 as one that does not exist.
  if (!visible) throw new NotFoundError();
  const version = await liveVersion(courseId);
  if (!version) throw new NotFoundError();

  const id = await prisma.$transaction(async (tx) => {
    const existing = await tx.enrollment.findFirst({
      where: { userId: authz.id, courseId, status: { not: "CANCELLED" } },
      select: { id: true },
    });
    if (existing) return existing.id;
    const created = await tx.enrollment.create({
      data: {
        userId: authz.id,
        courseId,
        versionId: version.id,
        source: "SELF",
      },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "ENROLLMENT_CREATED",
        entityType: "Enrollment",
        entityId: created.id,
        metadata: { courseId, versionId: version.id, source: "SELF" },
      },
      tx,
    );
    return created.id;
  });
  return toDto(
    await prisma.enrollment.findUniqueOrThrow({
      where: { id },
      include: enrollmentInclude,
    }),
  );
}

// ------------------------------------------------------------- assigning

/** Assigns a course to people and groups. Skips, with a reason, anyone who cannot be assigned. */
export async function assignCourse(
  authz: AuthorizedUser,
  input: AssignInput,
): Promise<AssignResultDto> {
  assert(authz, "ENROLLMENT_ASSIGN");
  const dueAt = input.dueAt ? new Date(input.dueAt) : null;
  if (dueAt && dueAt.getTime() <= Date.now()) {
    throw new NotReadyError("Son tarih geçmişte olamaz.", [
      { field: "dueAt", message: "Son tarih gelecekte olmalı." },
    ]);
  }
  const version = await liveVersion(input.courseId);
  if (!version) {
    throw new ConflictError("Bu kurs yayında değil; atanamaz.");
  }

  // Groups expand to whoever is in them right now.
  const members = input.groupIds.length
    ? await prisma.userGroup.findMany({
        where: { groupId: { in: input.groupIds } },
        select: { userId: true },
      })
    : [];
  const ids = [...new Set([...input.userIds, ...members.map((m) => m.userId)])];
  const users = await prisma.user.findMany({
    where: { id: { in: ids }, deletedAt: null },
    select: { id: true, displayName: true, status: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  const result: AssignResultDto = { assigned: [], skipped: [] };

  const active = users.filter((u) => {
    if (u.status === "ACTIVE") return true;
    result.skipped.push({
      userId: u.id,
      userName: u.displayName,
      reason: "INACTIVE",
    });
    return false;
  });
  const assigner = await prisma.user.findUniqueOrThrow({
    where: { id: authz.id },
    select: { displayName: true },
  });

  await prisma.$transaction(async (tx) => {
    // The partial unique index is the guard; skipDuplicates turns a conflict into "not created".
    const created = await tx.enrollment.createManyAndReturn({
      data: active.map((u) => ({
        userId: u.id,
        courseId: input.courseId,
        versionId: version.id,
        source: "ASSIGNED" as const,
        assignedById: authz.id,
        dueAt,
      })),
      skipDuplicates: true,
    });
    const createdFor = new Set(created.map((e) => e.userId));
    // A person who enrolled themselves first is assigned all the same: the
    // existing live enrollment takes the assignment (and its due date), so
    // pre-enrolling cannot dodge a deadline. Anything else is reported as is.
    const adopted: typeof created = [];
    for (const u of active) {
      if (createdFor.has(u.id)) continue;
      await tx.$queryRaw`SELECT id FROM "Enrollment" WHERE "userId" = ${u.id}::uuid AND "courseId" = ${input.courseId}::uuid AND status = 'ACTIVE'::"EnrollmentStatus" AND source = 'SELF'::"EnrollmentSource" FOR UPDATE`;
      const self = await tx.enrollment.findFirst({
        where: {
          userId: u.id,
          courseId: input.courseId,
          status: "ACTIVE",
          source: "SELF",
        },
      });
      if (self) {
        adopted.push(
          await tx.enrollment.update({
            where: { id: self.id },
            data: { source: "ASSIGNED", assignedById: authz.id, dueAt },
          }),
        );
      } else {
        result.skipped.push({
          userId: u.id,
          userName: u.displayName,
          reason: "ALREADY_ENROLLED",
        });
      }
    }
    for (const e of [...created, ...adopted]) {
      const user = byId.get(e.userId);
      result.assigned.push({
        enrollmentId: e.id,
        userId: e.userId,
        userName: user?.displayName ?? "",
      });
      await writeAudit(
        {
          actorId: authz.id,
          action: "ENROLLMENT_ASSIGNED",
          entityType: "Enrollment",
          entityId: e.id,
          metadata: {
            courseId: input.courseId,
            versionId: version.id,
            userId: e.userId,
            dueAt: dueAt?.toISOString() ?? null,
          },
        },
        tx,
      );
      await writeNotification(
        {
          recipientId: e.userId,
          type: "ASSIGNMENT_CREATED",
          title: "Size bir eğitim atandı",
          body: `${assigner.displayName}, "${version.title}" eğitimini size atadı.${
            dueAt ? ` Son tarih: ${formatDate(dueAt)}.` : ""
          }`,
          entityType: "course",
          entityId: input.courseId,
          actorId: authz.id,
          email: {
            templateKey: "assignment_created",
            variables: {
              assignerName: assigner.displayName,
              courseTitle: version.title,
              dueLine: dueAt ? `Son tarih: ${formatDate(dueAt)}` : "",
              courseUrl: courseUrl(input.courseId),
            },
          },
        },
        tx,
      );
    }
  });
  return result;
}

/**
 * Cancels an assignment or a self-enrollment that has not been completed; the
 * person is told. A self-enrollment must be revocable too: access to a restricted
 * course must end when the person stops being eligible.
 */
export async function cancelAssignment(
  authz: AuthorizedUser,
  enrollmentId: string,
  reason?: string,
): Promise<AssignmentRowDto> {
  assert(authz, "ENROLLMENT_ASSIGN");
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Enrollment" WHERE id = ${enrollmentId}::uuid FOR UPDATE`;
    const row = await tx.enrollment.findUnique({
      where: { id: enrollmentId },
      include: enrollmentInclude,
    });
    if (!row) throw new NotFoundError();
    if (row.status !== "ACTIVE") {
      throw new ConflictError(
        row.status === "COMPLETED"
          ? "Tamamlanmış atama iptal edilemez."
          : "Bu atama zaten iptal edilmiş.",
      );
    }
    const assigned = row.source === "ASSIGNED";
    await tx.enrollment.update({
      where: { id: row.id },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        cancelledById: authz.id,
      },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "ENROLLMENT_CANCELLED",
        entityType: "Enrollment",
        entityId: row.id,
        metadata: {
          courseId: row.courseId,
          userId: row.userId,
          source: row.source,
          ...(reason ? { reason } : {}),
        },
      },
      tx,
    );
    await writeNotification(
      {
        recipientId: row.userId,
        type: "ASSIGNMENT_CANCELLED",
        title: assigned
          ? "Eğitim atamanız iptal edildi"
          : "Eğitim kaydınız iptal edildi",
        body: assigned
          ? `"${row.version.title}" eğitimi için size yapılan atama iptal edildi.`
          : `"${row.version.title}" eğitimine olan kaydınız bir yetkili tarafından iptal edildi.`,
        entityType: "course",
        entityId: row.courseId,
        actorId: authz.id,
        // The mail template speaks of an assignment: a self-enrollment gets the in-app notice only.
        ...(assigned
          ? {
              email: {
                templateKey: "assignment_cancelled",
                variables: { courseTitle: row.version.title },
              },
            }
          : {}),
      },
      tx,
    );
  });
  const rows = await listAssignments(authz, { enrollmentId });
  return rows[0];
}

export interface AssignmentFilter {
  status?: "ACTIVE" | "COMPLETED" | "CANCELLED";
  courseId?: string;
  overdue?: boolean;
  enrollmentId?: string;
}

export async function listAssignments(
  authz: AuthorizedUser,
  filter: AssignmentFilter = {},
): Promise<AssignmentRowDto[]> {
  assert(authz, "ENROLLMENT_ASSIGN");
  const now = new Date();
  const rows = await prisma.enrollment.findMany({
    where: {
      ...(filter.enrollmentId ? { id: filter.enrollmentId } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.courseId ? { courseId: filter.courseId } : {}),
      ...(filter.overdue ? { status: "ACTIVE", dueAt: { lt: now } } : {}),
    },
    include: {
      ...enrollmentInclude,
      user: { select: { displayName: true, email: true } },
    },
    orderBy: [{ createdAt: "desc" }],
    take: 500,
  });
  const percents = await progressPercents(rows);
  return rows.map((r) => ({
    ...toDto(r, now, percents.get(r.id) ?? 0),
    userId: r.userId,
    userName: r.user.displayName,
    userEmail: r.user.email,
  }));
}

/** People and groups to pick from when assigning. */
export async function searchAssignees(
  authz: AuthorizedUser,
  q: string,
): Promise<AssigneeSearchDto> {
  assert(authz, "ENROLLMENT_ASSIGN");
  const term = q.trim();
  if (term.length < 2) return { users: [], groups: [] };
  const [users, groups] = await Promise.all([
    prisma.user.findMany({
      where: {
        status: "ACTIVE",
        deletedAt: null,
        OR: [
          { displayName: { contains: term, mode: "insensitive" } },
          { email: { contains: term, mode: "insensitive" } },
        ],
      },
      select: { id: true, displayName: true, email: true },
      orderBy: { displayName: "asc" },
      take: 10,
    }),
    prisma.group.findMany({
      where: { isActive: true, name: { contains: term, mode: "insensitive" } },
      select: { id: true, name: true, _count: { select: { members: true } } },
      orderBy: { name: "asc" },
      take: 10,
    }),
  ]);
  return {
    users,
    groups: groups.map((g) => ({
      id: g.id,
      name: g.name,
      memberCount: g._count.members,
    })),
  };
}

// ------------------------------------------------------------ my learning

export async function listMyEnrollments(
  authz: AuthorizedUser,
): Promise<EnrollmentDto[]> {
  const now = new Date();
  const rows = await prisma.enrollment.findMany({
    where: { userId: authz.id, status: { not: "CANCELLED" } },
    include: enrollmentInclude,
    orderBy: { createdAt: "desc" },
  });
  const percents = await progressPercents(rows);
  return rows.map((r) => toDto(r, now, percents.get(r.id) ?? 0));
}

/** Ana sayfa: what is assigned to me, what I am working on, what is new. */
export async function homeFeed(authz: AuthorizedUser): Promise<HomeFeedDto> {
  const mine = await listMyEnrollments(authz);
  const dueOrder = (a: EnrollmentDto, b: EnrollmentDto) =>
    (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999");
  const enrolledIds = new Set(mine.map((e) => e.courseId));

  const fresh = await prisma.course.findMany({
    where: { ...visibleCourseWhere(authz), id: { notIn: [...enrolledIds] } },
    include: { category: { select: { name: true } } },
    orderBy: { updatedAt: "desc" },
    take: 12,
  });
  const versions = await prisma.courseVersion.findMany({
    where: {
      id: {
        in: fresh
          .map((c) => c.publishedVersionId)
          .filter((v): v is string => !!v),
      },
    },
    select: { id: true, title: true, level: true },
  });
  const vById = new Map(versions.map((v) => [v.id, v]));

  return {
    assigned: mine
      .filter((e) => e.status === "ACTIVE" && e.source === "ASSIGNED")
      .sort(dueOrder),
    inProgress: mine.filter(
      (e) => e.status === "ACTIVE" && e.source === "SELF",
    ),
    completed: mine.filter((e) => e.status === "COMPLETED"),
    newCourses: fresh.flatMap((c) => {
      const v = c.publishedVersionId
        ? vById.get(c.publishedVersionId)
        : undefined;
      return v
        ? [
            {
              id: c.id,
              title: v.title,
              level: v.level,
              categoryName: c.category?.name ?? null,
            },
          ]
        : [];
    }),
  };
}

/** Every live course, for the assignment picker (assigning ignores who may browse a course). */
export async function listAssignableCourses(
  authz: AuthorizedUser,
): Promise<{ id: string; title: string }[]> {
  assert(authz, "ENROLLMENT_ASSIGN");
  const courses = await prisma.course.findMany({
    where: { status: "ACTIVE", publishedVersionId: { not: null } },
    select: { id: true, publishedVersionId: true },
  });
  const versions = await prisma.courseVersion.findMany({
    where: {
      id: {
        in: courses
          .map((c) => c.publishedVersionId)
          .filter((v): v is string => !!v),
      },
    },
    select: { id: true, title: true },
  });
  const title = new Map(versions.map((v) => [v.id, v.title]));
  return courses
    .map((c) => ({
      id: c.id,
      title: title.get(c.publishedVersionId ?? "") ?? "",
    }))
    .filter((c) => c.title)
    .sort((a, b) => a.title.localeCompare(b.title, "tr"));
}
