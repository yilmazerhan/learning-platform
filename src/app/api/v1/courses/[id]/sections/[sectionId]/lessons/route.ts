import { protectedHandler } from "@/server/http/handler";
import {
  addLesson,
  createLessonSchema,
  type CreateLessonInput,
} from "@/modules/catalog";

export const POST = protectedHandler<CreateLessonInput, undefined>(
  { schema: createLessonSchema, permission: "COURSE_EDIT" },
  async ({ authz, params, input }) => ({
    data: await addLesson(authz, params.id, params.sectionId, input),
    status: 201,
  }),
);
