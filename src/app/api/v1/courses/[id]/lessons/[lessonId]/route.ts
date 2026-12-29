import { protectedHandler } from "@/server/http/handler";
import {
  deleteLesson,
  updateLesson,
  updateLessonSchema,
  type UpdateLessonInput,
} from "@/modules/catalog";

export const PATCH = protectedHandler<UpdateLessonInput, undefined>(
  { schema: updateLessonSchema, permission: "COURSE_EDIT" },
  async ({ authz, params, input }) => ({
    data: await updateLesson(authz, params.id, params.lessonId, input),
  }),
);

export const DELETE = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params }) => ({
    data: await deleteLesson(authz, params.id, params.lessonId),
  }),
);
