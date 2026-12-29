/**
 * Permanent deletion of a course: the course, every version, section, lesson and
 * quiz, every enrollment with its progress, attempts and certificates, and the
 * videos with all their files. Archiving stays the way to withdraw a course
 * while keeping its history; this is the way to remove it entirely.
 */
import { rm } from "node:fs/promises";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { ConflictError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import { type AuthorizedUser, ForbiddenError } from "@/modules/authorization";
import { resolveStorageKey } from "@/modules/files";
import { authorizeCourse, lockCourse } from "./service";

export interface CourseDeletionImpactDto {
  title: string;
  versions: number;
  enrollments: number;
  certificates: number;
  videos: number;
  /** A course with learners or a published version can only be removed by someone who manages all courses. */
  needsManageAll: boolean;
}

/** Videos of this course that no lesson of another course uses. */
async function videoIdsOnlyUsedBy(courseId: string): Promise<string[]> {
  const videos = await prisma.video.findMany({
    where: {
      lessons: {
        some: { section: { version: { courseId } } },
        none: { section: { version: { courseId: { not: courseId } } } },
      },
    },
    select: { id: true },
  });
  return videos.map((v) => v.id);
}

export async function courseDeletionImpact(
  authz: AuthorizedUser,
  courseId: string,
): Promise<CourseDeletionImpactDto> {
  await authorizeCourse(authz, "COURSE_DELETE", courseId);
  const [course, versions, enrollments, certificates, published, videoIds] =
    await Promise.all([
      prisma.course.findUniqueOrThrow({
        where: { id: courseId },
        select: {
          versions: {
            orderBy: { number: "desc" },
            take: 1,
            select: { title: true },
          },
        },
      }),
      prisma.courseVersion.count({ where: { courseId } }),
      prisma.enrollment.count({ where: { courseId } }),
      prisma.certificate.count({ where: { courseId } }),
      prisma.courseVersion.count({
        where: { courseId, status: { in: ["PUBLISHED", "ARCHIVED"] } },
      }),
      videoIdsOnlyUsedBy(courseId),
    ]);
  return {
    title: course.versions[0]?.title ?? "",
    versions,
    enrollments,
    certificates,
    videos: videoIds.length,
    needsManageAll: enrollments > 0 || published > 0,
  };
}

export async function purgeCourse(
  authz: AuthorizedUser,
  courseId: string,
): Promise<
  { result: "PURGED" } & Omit<CourseDeletionImpactDto, "needsManageAll">
> {
  await authorizeCourse(authz, "COURSE_DELETE", courseId);

  const { outcome, videoIds, openUploads } = await prisma.$transaction(
    async (tx) => {
      await lockCourse(tx, courseId);

      const [versions, enrollments, certificates, published, lessons] =
        await Promise.all([
          tx.courseVersion.findMany({
            where: { courseId },
            orderBy: { number: "desc" },
            select: { id: true, title: true },
          }),
          tx.enrollment.count({ where: { courseId } }),
          tx.certificate.count({ where: { courseId } }),
          tx.courseVersion.count({
            where: { courseId, status: { in: ["PUBLISHED", "ARCHIVED"] } },
          }),
          tx.lesson.findMany({
            where: { section: { version: { courseId } } },
            select: { id: true, videoId: true },
          }),
        ]);

      // Learners' progress and certificates go with the course: only someone who manages all courses may do that.
      if (
        (enrollments > 0 || published > 0) &&
        !authz.permissions.has("COURSE_MANAGE_ALL")
      ) {
        throw new ForbiddenError("COURSE_MANAGE_ALL");
      }

      const candidateIds = [
        ...new Set(lessons.flatMap((l) => (l.videoId ? [l.videoId] : []))),
      ];
      const shared = await tx.lesson.findMany({
        where: {
          videoId: { in: candidateIds },
          section: { version: { courseId: { not: courseId } } },
        },
        select: { videoId: true },
      });
      const keep = new Set(shared.map((l) => l.videoId));
      const videoIds = candidateIds.filter((id) => !keep.has(id));

      // A video that is being transcoded would write its files back after they are gone.
      const busy = await tx.video.count({
        where: { id: { in: videoIds }, status: "PROCESSING" },
      });
      if (busy > 0) {
        throw new ConflictError(
          "Bir video hâlâ işleniyor. İşlem bitince tekrar deneyin.",
        );
      }

      // Uploads still in progress for this course's lessons are abandoned.
      const openUploads = await tx.uploadSession.findMany({
        where: {
          status: "OPEN",
          lessonId: { in: lessons.map((l) => l.id) },
        },
        select: { id: true },
      });
      if (openUploads.length) {
        await tx.uploadSession.updateMany({
          where: { id: { in: openUploads.map((u) => u.id) } },
          data: { status: "ABORTED" },
        });
      }

      // Enrollments restrict the course and its versions, so they go first (progress,
      // attempts and certificates follow them).
      await tx.enrollment.deleteMany({ where: { courseId } });
      await tx.course.update({
        where: { id: courseId },
        data: { currentVersionId: null, publishedVersionId: null },
      });
      await tx.course.delete({ where: { id: courseId } });
      await tx.video.deleteMany({ where: { id: { in: videoIds } } });
      await tx.notification.deleteMany({
        where: { entityType: "course", entityId: courseId },
      });

      const title = versions[0]?.title ?? "";
      await writeAudit(
        {
          actorId: authz.id,
          action: "COURSE_PURGED",
          entityType: "Course",
          entityId: courseId,
          metadata: {
            title,
            versions: versions.length,
            enrollments,
            certificates,
            videos: videoIds.length,
          },
        },
        tx,
      );
      return {
        outcome: {
          title,
          versions: versions.length,
          enrollments,
          certificates,
          videos: videoIds.length,
        },
        videoIds,
        openUploads: openUploads.map((u) => u.id),
      };
    },
  );

  // Files last, outside the transaction: a failure here leaves unreferenced files, never a broken course.
  for (const id of openUploads) {
    await rm(resolveStorageKey(config.STORAGE_PATH, `tmp/uploads/${id}.part`), {
      force: true,
    }).catch(() => undefined);
  }
  for (const id of videoIds) {
    await rm(resolveStorageKey(config.STORAGE_PATH, `videos/${id}`), {
      recursive: true,
      force: true,
    }).catch(() => undefined);
  }
  return { result: "PURGED", ...outcome };
}
