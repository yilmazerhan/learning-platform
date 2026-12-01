import { protectedHandler } from "@/server/http/handler";
import {
  createCourse,
  createCourseSchema,
  listCourses,
  type CreateCourseInput,
} from "@/modules/catalog";

/** The courses the caller teaches (all of them for COURSE_MANAGE_ALL). */
export const GET = protectedHandler(
  { permission: "COURSE_VIEW" },
  async ({ authz }) => ({ data: await listCourses(authz) }),
);

export const POST = protectedHandler<CreateCourseInput, undefined>(
  { schema: createCourseSchema, permission: "COURSE_EDIT" },
  async ({ authz, input }) => ({
    data: await createCourse(authz, input),
    status: 201,
  }),
);
