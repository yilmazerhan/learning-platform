import { protectedHandler } from "@/server/http/handler";
import {
  deleteQuiz,
  getQuizForEditor,
  quizSchema,
  saveQuiz,
  type QuizInput,
} from "@/modules/assessments";

/** The section's quiz with its right answers — for the people who may edit or review the course. */
export const GET = protectedHandler(
  { permission: "COURSE_VIEW" },
  async ({ authz, params }) => ({
    data: await getQuizForEditor(authz, params.id, params.sectionId),
  }),
);

/** Creates or replaces the quiz. */
export const PUT = protectedHandler<QuizInput, undefined>(
  { schema: quizSchema, permission: "COURSE_EDIT" },
  async ({ authz, params, input }) => ({
    data: await saveQuiz(authz, params.id, params.sectionId, input),
  }),
);

export const DELETE = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params }) => {
    await deleteQuiz(authz, params.id, params.sectionId);
    return { data: { success: true } };
  },
);
