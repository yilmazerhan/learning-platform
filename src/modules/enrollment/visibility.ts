/**
 * Who may see a published course. A restricted course is visible to its
 * department and group rules, to anyone enrolled in it (an assignment opens
 * a course whatever the rules say), and to the people who teach or manage it.
 */
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import type { AuthorizedUser } from "@/modules/authorization";

/** A Prisma filter on `Course` selecting the live, active courses `authz` may see. */
export function visibleCourseWhere(
  authz: AuthorizedUser,
): Prisma.CourseWhereInput {
  const ruleMatches: Prisma.CourseVisibilityRuleWhereInput[] = [
    { kind: "GROUP", targetId: { in: [...authz.groupIds] } },
  ];
  if (authz.departmentId) {
    ruleMatches.push({ kind: "DEPARTMENT", targetId: authz.departmentId });
  }
  const seesAll = authz.permissions.has("COURSE_MANAGE_ALL");
  return {
    status: "ACTIVE",
    publishedVersionId: { not: null },
    ...(seesAll
      ? {}
      : {
          OR: [
            { ownerId: authz.id },
            { instructors: { some: { userId: authz.id } } },
            {
              enrollments: {
                some: { userId: authz.id, status: { not: "CANCELLED" } },
              },
            },
            { versions: { some: { status: "PUBLISHED", restricted: false } } },
            {
              versions: {
                some: {
                  status: "PUBLISHED",
                  rules: { some: { OR: ruleMatches } },
                },
              },
            },
          ],
        }),
  };
}

/** True when `userId` is enrolled (and not cancelled) in a version that contains `videoId`. */
export async function isEnrolledForVideo(
  userId: string,
  videoId: string,
): Promise<boolean> {
  const hit = await prisma.enrollment.findFirst({
    where: {
      userId,
      status: { in: ["ACTIVE", "COMPLETED"] },
      version: { sections: { some: { lessons: { some: { videoId } } } } },
    },
    select: { id: true },
  });
  return hit !== null;
}
