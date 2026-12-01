import { protectedHandler } from "@/server/http/handler";
import {
  deleteOrArchiveCourse,
  getCourse,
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

/** Deletes a never-published course; archives one with history. */
export const DELETE = protectedHandler(
  { permission: "COURSE_DELETE" },
  async ({ authz, params }) => ({
    data: await deleteOrArchiveCourse(authz, params.id),
  }),
);
