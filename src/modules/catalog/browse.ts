/**
 * The catalogue a participant sees: live courses, filtered by who may see
 * them, searchable in Turkish. Search folds ı/İ/ş/ğ/ü/ö/ç and case on both
 * sides (`tr_norm` in the database), so "is guvenligi" finds "İş Güvenliği".
 * Every word must occur as a substring; words of five letters or more may drop
 * their last letter, which covers the usual consonant softening before a
 * suffix. It is not a stemmer: "kitaplar" does not find "kitap" by design.
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { NotFoundError } from "@/server/http/handler";
import type { AuthorizedUser } from "@/modules/authorization";
import { visibleCourseWhere } from "@/modules/enrollment";

export interface CatalogFilter {
  q?: string;
  categoryId?: string;
  level?: "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
}

export interface CatalogEnrollmentDto {
  id: string;
  status: "ACTIVE" | "COMPLETED";
  source: "SELF" | "ASSIGNED";
  dueAt: string | null;
}

export interface CatalogCourseDto {
  id: string;
  title: string;
  summary: string;
  level: "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
  categoryId: string | null;
  categoryName: string | null;
  instructors: string[];
  sectionCount: number;
  lessonCount: number;
  durationSec: number;
  enrollment: CatalogEnrollmentDto | null;
}

export interface CatalogDetailDto extends CatalogCourseDto {
  description: string;
  outcomes: string[];
  passRate: number;
  versionNumber: number;
  sections: {
    id: string;
    title: string;
    lessons: { id: string; title: string; durationSec: number | null }[];
  }[];
}

const SUMMARY_CHARS = 180;

/** Ids of live courses matching `q`, best (title) matches first. Every word must appear somewhere in the course's text. */
async function searchCourseIds(q: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    WITH words AS (
      -- A long word also matches without its last letter: Turkish softens a final
      -- consonant before a suffix (sağlık → sağlığı, güvenlik → güvenliği).
      SELECT t, CASE WHEN length(t) >= 5 THEN left(t, -1) ELSE t END AS stem
        FROM unnest(regexp_split_to_array(trim(tr_norm(${q})), '\\s+')) AS t WHERE t <> ''
    ), live AS (
      SELECT c.id, v.title,
        v.title || ' ' || v.description || ' ' || v.outcomes::text || ' ' ||
          coalesce((SELECT string_agg(l.title, ' ')
                      FROM "Section" s JOIN "Lesson" l ON l."sectionId" = s.id
                     WHERE s."versionId" = v.id), '') AS hay
      FROM "Course" c JOIN "CourseVersion" v ON v.id = c."publishedVersionId"
    )
    SELECT live.id FROM live
    WHERE NOT EXISTS (
      SELECT 1 FROM words
       WHERE tr_norm(live.hay) NOT LIKE '%' || replace(replace(replace(words.t, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'
         AND tr_norm(live.hay) NOT LIKE '%' || replace(replace(replace(words.stem, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'
    )
    ORDER BY NOT NOT EXISTS (
      SELECT 1 FROM words
       WHERE tr_norm(live.title) NOT LIKE '%' || replace(replace(replace(words.t, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'
         AND tr_norm(live.title) NOT LIKE '%' || replace(replace(replace(words.stem, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'
    ), live.title
  `);
  return rows.map((r) => r.id);
}

const courseInclude = {
  category: { select: { name: true } },
  instructors: { include: { user: { select: { displayName: true } } } },
} satisfies Prisma.CourseInclude;

function summarize(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > SUMMARY_CHARS
    ? `${flat.slice(0, SUMMARY_CHARS).trimEnd()}…`
    : flat;
}

export async function listCatalog(
  authz: AuthorizedUser,
  filter: CatalogFilter = {},
): Promise<CatalogCourseDto[]> {
  // A NUL byte is not valid text for the database; it can only be an attack or a mistake.
  const q = (filter.q ?? "").replaceAll("\u0000", "").trim();
  const matched = q ? await searchCourseIds(q) : null;
  if (matched && matched.length === 0) return [];

  const courses = await prisma.course.findMany({
    where: {
      ...visibleCourseWhere(authz),
      ...(matched ? { id: { in: matched } } : {}),
      ...(filter.categoryId ? { categoryId: filter.categoryId } : {}),
    },
    include: courseInclude,
  });
  const versions = await prisma.courseVersion.findMany({
    where: {
      id: {
        in: courses
          .map((c) => c.publishedVersionId)
          .filter((v): v is string => !!v),
      },
    },
    include: {
      sections: {
        include: {
          lessons: { include: { video: { select: { durationSec: true } } } },
        },
      },
    },
  });
  const vById = new Map(versions.map((v) => [v.id, v]));
  const enrollments = await prisma.enrollment.findMany({
    where: {
      userId: authz.id,
      courseId: { in: courses.map((c) => c.id) },
      status: { not: "CANCELLED" },
    },
  });
  const eByCourse = new Map(enrollments.map((e) => [e.courseId, e]));

  const out: CatalogCourseDto[] = [];
  for (const c of courses) {
    const v = c.publishedVersionId
      ? vById.get(c.publishedVersionId)
      : undefined;
    if (!v || (filter.level && v.level !== filter.level)) continue;
    const lessons = v.sections.flatMap((s) => s.lessons);
    const e = eByCourse.get(c.id);
    out.push({
      id: c.id,
      title: v.title,
      summary: summarize(v.description),
      level: v.level,
      categoryId: c.categoryId,
      categoryName: c.category?.name ?? null,
      instructors: c.instructors.map((i) => i.user.displayName),
      sectionCount: v.sections.length,
      lessonCount: lessons.length,
      durationSec: Math.round(
        lessons.reduce((n, l) => n + (l.video?.durationSec ?? 0), 0),
      ),
      enrollment:
        e && e.status !== "CANCELLED"
          ? {
              id: e.id,
              status: e.status,
              source: e.source,
              dueAt: e.dueAt?.toISOString() ?? null,
            }
          : null,
    });
  }
  // With a search, keep the relevance order; otherwise alphabetical.
  if (matched) {
    const rank = new Map(matched.map((id, i) => [id, i]));
    out.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  } else {
    out.sort((a, b) => a.title.localeCompare(b.title, "tr"));
  }
  return out;
}

export async function getCatalogCourse(
  authz: AuthorizedUser,
  courseId: string,
): Promise<CatalogDetailDto> {
  const course = await prisma.course.findFirst({
    where: { id: courseId, ...visibleCourseWhere(authz) },
    include: courseInclude,
  });
  if (!course?.publishedVersionId) throw new NotFoundError();
  const v = await prisma.courseVersion.findUniqueOrThrow({
    where: { id: course.publishedVersionId },
    include: {
      sections: {
        orderBy: { position: "asc" },
        include: {
          lessons: {
            orderBy: { position: "asc" },
            include: { video: { select: { durationSec: true } } },
          },
        },
      },
    },
  });
  const e = await prisma.enrollment.findFirst({
    where: { userId: authz.id, courseId, status: { not: "CANCELLED" } },
  });
  const lessons = v.sections.flatMap((s) => s.lessons);
  return {
    id: course.id,
    title: v.title,
    summary: summarize(v.description),
    description: v.description,
    level: v.level,
    categoryId: course.categoryId,
    categoryName: course.category?.name ?? null,
    instructors: course.instructors.map((i) => i.user.displayName),
    sectionCount: v.sections.length,
    lessonCount: lessons.length,
    durationSec: Math.round(
      lessons.reduce((n, l) => n + (l.video?.durationSec ?? 0), 0),
    ),
    outcomes: (v.outcomes as string[]) ?? [],
    passRate: v.passRate,
    versionNumber: v.number,
    sections: v.sections.map((s) => ({
      id: s.id,
      title: s.title,
      lessons: s.lessons.map((l) => ({
        id: l.id,
        title: l.title,
        durationSec: l.video?.durationSec ?? null,
      })),
    })),
    enrollment:
      e && e.status !== "CANCELLED"
        ? {
            id: e.id,
            status: e.status,
            source: e.source,
            dueAt: e.dueAt?.toISOString() ?? null,
          }
        : null,
  };
}
