/**
 * Reports. Every report is scoped on the server: an admin sees every course,
 * an instructor only the courses they teach, asking for another course is
 * refused. Rows are flat (string | number | null) so one function serves the
 * screen, JSON and CSV.
 */
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { NotReadyError } from "@/server/http/handler";
import { EnrollmentStatus } from "@/generated/prisma/enums";
import { writeAudit } from "@/modules/audit";
import { ForbiddenError, type AuthorizedUser } from "@/modules/authorization";
import { progressPercents } from "@/modules/progress";

export const REPORT_TYPES = [
  "progress",
  "activity",
  "course",
  "assignments",
  "certificates",
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export interface ReportFilters {
  courseId?: string;
  userId?: string;
  /** Matches a person's name or e-mail. */
  q?: string;
  status?: string;
  from?: Date;
  to?: Date;
}

type Cell = string | number | null;
export interface ReportResult {
  type: ReportType;
  title: string;
  columns: { key: string; header: string }[];
  rows: Record<string, Cell>[];
  summary: { label: string; value: number }[];
}

const MAX_ROWS = 5000;
const iso = (d: Date | null | undefined): string | null =>
  d?.toISOString() ?? null;

/** Course ids the person may report on; null means all of them. */
async function scope(authz: AuthorizedUser): Promise<string[] | null> {
  if (!authz.permissions.has("REPORT_VIEW"))
    throw new ForbiddenError("REPORT_VIEW");
  if (authz.permissions.has("COURSE_MANAGE_ALL")) return null;
  const mine = await prisma.course.findMany({
    where: {
      OR: [
        { ownerId: authz.id },
        { instructors: { some: { userId: authz.id } } },
      ],
    },
    select: { id: true },
  });
  return mine.map((c) => c.id);
}

/** The course filter to apply, refusing a course outside the person's scope. */
function courseWhere(
  allowed: string[] | null,
  courseId?: string,
): { in: string[] } | string | undefined {
  if (courseId) {
    if (allowed && !allowed.includes(courseId))
      throw new ForbiddenError("REPORT_VIEW");
    return courseId;
  }
  return allowed ? { in: allowed } : undefined;
}

const clean = (q: string) => q.replaceAll("\u0000", "");

const userWhere = (f: ReportFilters): Prisma.UserWhereInput => ({
  ...(f.userId ? { id: f.userId } : {}),
  ...(f.q
    ? {
        OR: [
          { displayName: { contains: clean(f.q), mode: "insensitive" } },
          { email: { contains: clean(f.q), mode: "insensitive" } },
        ],
      }
    : {}),
});

const range = (f: ReportFilters) =>
  f.from || f.to
    ? { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) }
    : undefined;

export async function runReport(
  authz: AuthorizedUser,
  type: ReportType,
  filters: ReportFilters,
  format: "screen" | "json" | "csv" = "screen",
): Promise<ReportResult> {
  const allowed = await scope(authz);
  const course = courseWhere(allowed, filters.courseId);
  const result = await {
    progress: progressReport,
    activity: activityReport,
    course: courseReport,
    assignments: assignmentsReport,
    certificates: certificatesReport,
  }[type](course, filters);
  await writeAudit({
    actorId: authz.id,
    action: "REPORT_RUN",
    entityType: "Report",
    entityId: type,
    metadata: {
      format,
      courseId: filters.courseId ?? null,
      userId: filters.userId ?? null,
      rows: result.rows.length,
    },
  });
  return result;
}

type CourseFilter = { in: string[] } | string | undefined;

// ---------------------------------------------------------------- progress

async function progressReport(
  course: CourseFilter,
  f: ReportFilters,
): Promise<ReportResult> {
  const status = f.status
    ? Object.values(EnrollmentStatus).find((s) => s === f.status)
    : undefined;
  if (f.status && !status) {
    throw new NotReadyError("Rapor filtresi geçersiz.", [
      { field: "status", message: "Geçersiz durum." },
    ]);
  }
  const enrollments = await prisma.enrollment.findMany({
    where: {
      ...(course ? { courseId: course } : {}),
      ...(status ? { status } : {}),
      ...(range(f) ? { createdAt: range(f) } : {}),
      user: userWhere(f),
    },
    include: {
      user: { select: { displayName: true, email: true } },
      version: {
        select: {
          title: true,
          number: true,
          sections: { select: { id: true } },
        },
      },
      certificate: {
        select: { number: true, issuedAt: true, revokedAt: true },
      },
      sectionProgress: { select: { state: true, cycle: true } },
      quizAttempts: {
        where: { submittedAt: { not: null } },
        select: { id: true },
      },
    },
    orderBy: { createdAt: "desc" },
    take: MAX_ROWS,
  });
  const percents = await progressPercents(
    enrollments.map((e) => ({ id: e.id, versionId: e.versionId })),
  );
  const rows = enrollments.map((e) => ({
    user: e.user.displayName,
    email: e.user.email,
    course: e.version.title,
    version: e.version.number,
    source: e.source === "ASSIGNED" ? "Atandı" : "Kendi seçti",
    status: e.status,
    enrolledAt: iso(e.createdAt),
    dueAt: iso(e.dueAt),
    completedAt: iso(e.completedAt),
    progressPercent: percents.get(e.id) ?? 0,
    sectionsPassed: e.sectionProgress.filter((s) => s.state === "PASSED")
      .length,
    sectionsTotal: e.version.sections.length,
    cycles: Math.max(1, ...e.sectionProgress.map((s) => s.cycle)),
    quizAttempts: e.quizAttempts.length,
    certificateNumber: e.certificate?.number ?? null,
    certificateDate: iso(e.certificate?.issuedAt),
    certificateRevoked: e.certificate
      ? e.certificate.revokedAt
        ? "Evet"
        : "Hayır"
      : null,
  }));
  return {
    type: "progress",
    title: "Kullanıcı ilerleme raporu",
    columns: [
      ["user", "Kişi"],
      ["email", "E-posta"],
      ["course", "Kurs"],
      ["version", "Sürüm"],
      ["source", "Kayıt türü"],
      ["status", "Durum"],
      ["enrolledAt", "Kayıt tarihi"],
      ["dueAt", "Son tarih"],
      ["completedAt", "Tamamlanma"],
      ["progressPercent", "İlerleme %"],
      ["sectionsPassed", "Geçilen bölüm"],
      ["sectionsTotal", "Toplam bölüm"],
      ["cycles", "Döngü"],
      ["quizAttempts", "Sınav denemesi"],
      ["certificateNumber", "Sertifika no"],
      ["certificateDate", "Sertifika tarihi"],
      ["certificateRevoked", "Sertifika iptal"],
    ].map(([key, header]) => ({ key, header })),
    rows,
    summary: [
      { label: "Kayıt", value: rows.length },
      {
        label: "Tamamlayan",
        value: rows.filter((r) => r.status === "COMPLETED").length,
      },
      {
        label: "Devam eden",
        value: rows.filter((r) => r.status === "ACTIVE").length,
      },
    ],
  };
}

// ---------------------------------------------------------------- activity

async function activityReport(
  course: CourseFilter,
  f: ReportFilters,
): Promise<ReportResult> {
  const user = userWhere(f);
  const lessonScope = course
    ? { section: { version: { courseId: course } } }
    : {};
  const [watch, attempts, certs, enrolls] = await Promise.all([
    prisma.watchSession.findMany({
      where: {
        user,
        lesson: lessonScope,
        ...(range(f) ? { startedAt: range(f) } : {}),
      },
      include: {
        user: { select: { displayName: true, email: true } },
        lesson: {
          select: {
            title: true,
            section: {
              select: { title: true, version: { select: { title: true } } },
            },
          },
        },
      },
      take: MAX_ROWS,
    }),
    prisma.quizAttempt.findMany({
      where: {
        user,
        submittedAt: { not: null, ...(range(f) ?? {}) },
        quiz: { section: course ? { version: { courseId: course } } : {} },
      },
      include: {
        user: { select: { displayName: true, email: true } },
        quiz: {
          select: {
            section: {
              select: { title: true, version: { select: { title: true } } },
            },
          },
        },
      },
      take: MAX_ROWS,
    }),
    prisma.certificate.findMany({
      where: {
        user,
        ...(course ? { courseId: course } : {}),
        ...(range(f) ? { issuedAt: range(f) } : {}),
      },
      include: { user: { select: { displayName: true, email: true } } },
      take: MAX_ROWS,
    }),
    prisma.enrollment.findMany({
      where: {
        user,
        ...(course ? { courseId: course } : {}),
        ...(range(f) ? { createdAt: range(f) } : {}),
      },
      include: {
        user: { select: { displayName: true, email: true } },
        version: { select: { title: true } },
      },
      take: MAX_ROWS,
    }),
  ]);

  type Event = { at: Date; row: Record<string, Cell> };
  const events: Event[] = [
    ...watch.map((w): Event => ({
      at: w.startedAt,
      row: {
        at: iso(w.startedAt),
        user: w.user.displayName,
        email: w.user.email,
        course: w.lesson.section.version.title,
        section: w.lesson.section.title,
        item: w.lesson.title,
        type: "Video izleme",
        cycle: w.cycle,
        detail: `${Math.round(w.acceptedSec)} sn izlendi${w.rejectedSec > 0 ? `, ${Math.round(w.rejectedSec)} sn kabul edilmedi` : ""}`,
        endedAt: iso(w.endedAt),
      },
    })),
    ...attempts.map((a): Event => ({
      at: a.submittedAt ?? a.startedAt,
      row: {
        at: iso(a.submittedAt),
        user: a.user.displayName,
        email: a.user.email,
        course: a.quiz.section.version.title,
        section: a.quiz.section.title,
        item: `Deneme ${a.attemptNo}`,
        type: "Sınav denemesi",
        cycle: a.cycle,
        detail: `Puan %${a.scorePercent ?? 0} — ${a.passed ? "geçti" : "kaldı"}`,
        endedAt: null,
      },
    })),
    ...certs.map((c): Event => ({
      at: c.issuedAt,
      row: {
        at: iso(c.issuedAt),
        user: c.user.displayName,
        email: c.user.email,
        course: c.courseTitle,
        section: null,
        item: c.number,
        type: "Sertifika",
        cycle: null,
        detail: c.revokedAt ? "İptal edildi" : "Verildi",
        endedAt: null,
      },
    })),
    ...enrolls.map((e): Event => ({
      at: e.createdAt,
      row: {
        at: iso(e.createdAt),
        user: e.user.displayName,
        email: e.user.email,
        course: e.version.title,
        section: null,
        item: null,
        type: e.source === "ASSIGNED" ? "Atama" : "Kayıt",
        cycle: null,
        detail: e.dueAt
          ? `Son tarih ${e.dueAt.toISOString().slice(0, 10)}`
          : "",
        endedAt: null,
      },
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, MAX_ROWS);

  const rows = events.map((e) => e.row);
  const count = (t: string) => rows.filter((r) => r.type === t).length;
  return {
    type: "activity",
    title: "Etkinlik kayıtları",
    columns: [
      ["at", "Zaman"],
      ["user", "Kişi"],
      ["email", "E-posta"],
      ["course", "Kurs"],
      ["section", "Bölüm"],
      ["item", "Ders / deneme"],
      ["type", "Tür"],
      ["cycle", "Döngü"],
      ["detail", "Ayrıntı"],
      ["endedAt", "Bitiş"],
    ].map(([key, header]) => ({ key, header })),
    rows,
    summary: [
      { label: "Video izleme", value: count("Video izleme") },
      { label: "Sınav denemesi", value: count("Sınav denemesi") },
      { label: "Sertifika", value: count("Sertifika") },
    ],
  };
}

// ------------------------------------------------------------------ course

async function courseReport(
  course: CourseFilter,
  f: ReportFilters,
): Promise<ReportResult> {
  const enrollments = await prisma.enrollment.findMany({
    where: {
      ...(course ? { courseId: course } : {}),
      ...(range(f) ? { createdAt: range(f) } : {}),
    },
    select: { id: true, courseId: true, versionId: true, status: true },
  });
  const versions = await prisma.courseVersion.findMany({
    where: { id: { in: [...new Set(enrollments.map((e) => e.versionId))] } },
    select: {
      id: true,
      title: true,
      number: true,
      sections: {
        orderBy: { position: "asc" },
        select: { id: true, title: true, quiz: { select: { id: true } } },
      },
    },
  });
  const states = await prisma.sectionProgress.findMany({
    where: { enrollmentId: { in: enrollments.map((e) => e.id) } },
  });
  const attempts = await prisma.quizAttempt.findMany({
    where: {
      enrollmentId: { in: enrollments.map((e) => e.id) },
      submittedAt: { not: null },
    },
    orderBy: [{ cycle: "asc" }, { attemptNo: "asc" }],
  });

  const rows: Record<string, Cell>[] = [];
  for (const v of versions) {
    const ofVersion = enrollments.filter((e) => e.versionId === v.id);
    const active = ofVersion.filter((e) => e.status !== "CANCELLED");
    for (const s of v.sections) {
      const st = states.filter((x) => x.sectionId === s.id);
      const passedAttempts = attempts.filter(
        (a) => a.quizId === s.quiz?.id && a.passed,
      );
      const atNo = (n: number) =>
        passedAttempts.filter((a) =>
          n === 3 ? a.attemptNo >= 3 : a.attemptNo === n,
        ).length;
      rows.push({
        course: v.title,
        version: v.number,
        section: s.title,
        enrolled: active.length,
        completedCourse: active.filter((e) => e.status === "COMPLETED").length,
        unlocked: st.length,
        passed: st.filter((x) => x.state === "PASSED").length,
        stuckOpen: st.filter((x) => x.state === "OPEN").length,
        rewatching: st.filter((x) => x.state === "REWATCH").length,
        passedFirstTry: atNo(1),
        passedSecondTry: atNo(2),
        passedThirdOrLater: atNo(3),
        // People who ran out of attempts here at least once (their cycle moved on).
        sentBackToVideos: st.filter((x) => x.cycle > 1).length,
      });
    }
  }
  const totalEnrolled = enrollments.filter(
    (e) => e.status !== "CANCELLED",
  ).length;
  return {
    type: "course",
    title: "Kurs raporu",
    columns: [
      ["course", "Kurs"],
      ["version", "Sürüm"],
      ["section", "Bölüm"],
      ["enrolled", "Kayıtlı"],
      ["completedCourse", "Kursu tamamlayan"],
      ["unlocked", "Sınavı açan"],
      ["passed", "Sınavı geçen"],
      ["stuckOpen", "Sınavda bekleyen"],
      ["rewatching", "Yeniden izleyen"],
      ["passedFirstTry", "1. denemede geçen"],
      ["passedSecondTry", "2. denemede geçen"],
      ["passedThirdOrLater", "3.+ denemede geçen"],
      ["sentBackToVideos", "Videolara gönderilen"],
    ].map(([key, header]) => ({ key, header })),
    rows,
    summary: [
      { label: "Kayıtlı", value: totalEnrolled },
      {
        label: "Tamamlayan",
        value: enrollments.filter((e) => e.status === "COMPLETED").length,
      },
      {
        label: "İptal",
        value: enrollments.filter((e) => e.status === "CANCELLED").length,
      },
    ],
  };
}

// ------------------------------------------------------------- assignments

async function assignmentsReport(
  course: CourseFilter,
  f: ReportFilters,
): Promise<ReportResult> {
  const now = new Date();
  const list = await prisma.enrollment.findMany({
    where: {
      source: "ASSIGNED",
      ...(course ? { courseId: course } : {}),
      ...(range(f) ? { createdAt: range(f) } : {}),
      user: userWhere(f),
    },
    include: {
      user: { select: { displayName: true, email: true } },
      assignedBy: { select: { displayName: true } },
      version: { select: { title: true } },
      watchSessions: { select: { id: true }, take: 1 },
    },
    orderBy: { createdAt: "desc" },
    take: MAX_ROWS,
  });
  const label = (e: (typeof list)[number]) =>
    e.status === "CANCELLED"
      ? "İptal edildi"
      : e.status === "COMPLETED"
        ? "Tamamladı"
        : e.dueAt && e.dueAt < now
          ? "Gecikti"
          : e.watchSessions.length === 0
            ? "Başlamadı"
            : "Devam ediyor";
  const rows = list.map((e) => ({
    user: e.user.displayName,
    email: e.user.email,
    course: e.version.title,
    assignedBy: e.assignedBy?.displayName ?? null,
    assignedAt: iso(e.createdAt),
    dueAt: iso(e.dueAt),
    state: label(e),
    completedAt: iso(e.completedAt),
  }));
  const filtered = f.status ? rows.filter((r) => r.state === f.status) : rows;
  const count = (s: string) => filtered.filter((r) => r.state === s).length;
  return {
    type: "assignments",
    title: "Atama raporu",
    columns: [
      ["user", "Kişi"],
      ["email", "E-posta"],
      ["course", "Kurs"],
      ["assignedBy", "Atayan"],
      ["assignedAt", "Atama tarihi"],
      ["dueAt", "Son tarih"],
      ["state", "Durum"],
      ["completedAt", "Tamamlanma"],
    ].map(([key, header]) => ({ key, header })),
    rows: filtered,
    summary: [
      "Başlamadı",
      "Devam ediyor",
      "Tamamladı",
      "Gecikti",
      "İptal edildi",
    ].map((s) => ({ label: s, value: count(s) })),
  };
}

// ------------------------------------------------------------ certificates

async function certificatesReport(
  course: CourseFilter,
  f: ReportFilters,
): Promise<ReportResult> {
  const certs = await prisma.certificate.findMany({
    where: {
      ...(course ? { courseId: course } : {}),
      ...(range(f) ? { issuedAt: range(f) } : {}),
      user: userWhere(f),
    },
    include: { user: { select: { email: true } } },
    orderBy: { issuedAt: "desc" },
    take: MAX_ROWS,
  });
  const rows = certs.map((c) => ({
    number: c.number,
    user: c.recipientName,
    email: c.user.email,
    course: c.courseTitle,
    issuedAt: iso(c.issuedAt),
    state: c.revokedAt ? "İptal edildi" : "Geçerli",
    revokedAt: iso(c.revokedAt),
    revokeReason: c.revokeReason,
  }));
  return {
    type: "certificates",
    title: "Sertifika raporu",
    columns: [
      ["number", "Sertifika no"],
      ["user", "Kişi"],
      ["email", "E-posta"],
      ["course", "Kurs"],
      ["issuedAt", "Veriliş"],
      ["state", "Durum"],
      ["revokedAt", "İptal tarihi"],
      ["revokeReason", "İptal gerekçesi"],
    ].map(([key, header]) => ({ key, header })),
    rows,
    summary: [
      {
        label: "Geçerli",
        value: rows.filter((r) => r.state === "Geçerli").length,
      },
      {
        label: "İptal",
        value: rows.filter((r) => r.state !== "Geçerli").length,
      },
    ],
  };
}

/** Courses the person may pick in the report filter. */
export async function reportCourseOptions(
  authz: AuthorizedUser,
): Promise<{ id: string; title: string }[]> {
  const allowed = await scope(authz);
  const courses = await prisma.course.findMany({
    where: allowed ? { id: { in: allowed } } : {},
    select: { id: true, currentVersionId: true, publishedVersionId: true },
  });
  const versions = await prisma.courseVersion.findMany({
    where: {
      id: {
        in: courses.map(
          (c) => c.publishedVersionId ?? c.currentVersionId ?? "",
        ),
      },
    },
    select: { id: true, title: true },
  });
  const title = new Map(versions.map((v) => [v.id, v.title]));
  return courses
    .map((c) => ({
      id: c.id,
      title: title.get(c.publishedVersionId ?? c.currentVersionId ?? "") ?? "",
    }))
    .filter((c) => c.title)
    .sort((a, b) => a.title.localeCompare(b.title, "tr"));
}
