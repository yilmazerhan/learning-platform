import { protectedHandler } from "@/server/http/handler";
import {
  deleteOrArchiveCourse,
  getCourse,
  purgeCourse,
  updateCourse,
  updateCourseSchema,
  type UpdateCourseInput,
} from "@/modules/catalog";

export const GET = protectedHandler(
  { permission: "COURSE_VIEW" },
  async ({ authz, params }) => ({ data: await getCourse(authz, params.id) }),
);

export const PATCH = protectedHandler<UpdateCourseInput, undefined>(
  { schema: updateCourseSchema, permission: "COURSE_EDIT" },
  async ({ authz, params, input }) => ({
    data: await updateCourse(authz, params.id, input),
  }),
);

/**
 * Without a query: deletes a never-published course, archives one with history.
 * With `?permanent=true`: removes the course for good, with its learners' records and all its videos.
 */
export const DELETE = protectedHandler(
  { permission: "COURSE_DELETE" },
  async ({ authz, params, request }) => ({
    data:
      request.nextUrl.searchParams.get("permanent") === "true"
        ? await purgeCourse(authz, params.id)
        : await deleteOrArchiveCourse(authz, params.id),
  }),
);
