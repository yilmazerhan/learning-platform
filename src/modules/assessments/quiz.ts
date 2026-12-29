/** Authoring: an instructor writes a section's quiz. Only while the version is a draft. */
import { prisma } from "@/server/db";
import { NotFoundError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import { ForbiddenError, type AuthorizedUser } from "@/modules/authorization";
// Deep import on purpose: the catalog index pulls in enrollment and progress, which depend on this module.
import {
  authorizeCourse,
  loadEditableVersion,
} from "@/modules/catalog/service";
import { getDefaultMaxAttempts } from "./settings";
import type { QuizDefinitionDto } from "./types";
import type { QuizInput } from "./validation";

async function toDefinition(quizId: string): Promise<QuizDefinitionDto> {
  const quiz = await prisma.quiz.findUniqueOrThrow({
    where: { id: quizId },
    include: {
      section: { select: { version: { select: { passRate: true } } } },
      questions: {
        orderBy: { position: "asc" },
        include: { choices: { orderBy: { position: "asc" } } },
      },
    },
  });
  return {
    id: quiz.id,
    sectionId: quiz.sectionId,
    passRate: quiz.passRate,
    maxAttempts: quiz.maxAttempts,
    effectivePassRate: quiz.passRate ?? quiz.section.version.passRate,
    effectiveMaxAttempts: quiz.maxAttempts ?? (await getDefaultMaxAttempts()),
    shuffleQuestions: quiz.shuffleQuestions,
    shuffleChoices: quiz.shuffleChoices,
    questions: quiz.questions.map((q) => ({
      key: q.questionKey,
      kind: q.kind,
      text: q.text,
      choices: q.choices.map((c) => ({ text: c.text, isCorrect: c.isCorrect })),
    })),
  };
}

/** The quiz with its right answers, for the people who may edit the course (or review it). */
export async function getQuizForEditor(
  authz: AuthorizedUser,
  courseId: string,
  sectionId: string,
): Promise<QuizDefinitionDto | null> {
  await authorizeCourse(authz, "COURSE_VIEW", courseId);
  const section = await prisma.section.findFirst({
    where: { id: sectionId, version: { courseId } },
    select: { quiz: { select: { id: true } } },
  });
  if (!section) throw new NotFoundError();
  return section.quiz ? toDefinition(section.quiz.id) : null;
}

/** Creates or replaces the section's quiz. Questions that keep their `key` stay comparable across versions. */
export async function saveQuiz(
  authz: AuthorizedUser,
  courseId: string,
  sectionId: string,
  input: QuizInput,
): Promise<QuizDefinitionDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  const canTuneAttempts = authz.permissions.has("COURSE_MANAGE_ALL");
  const quizId = await prisma.$transaction(async (tx) => {
    const version = await loadEditableVersion(tx, courseId);
    if (!version.sections.some((s) => s.id === sectionId))
      throw new NotFoundError();
    const existing = await tx.quiz.findUnique({ where: { sectionId } });

    // Only an admin changes the number of attempts; anyone else may leave it as it is.
    const wantsAttempts =
      input.maxAttempts === undefined
        ? (existing?.maxAttempts ?? null)
        : input.maxAttempts;
    if (wantsAttempts !== (existing?.maxAttempts ?? null) && !canTuneAttempts) {
      throw new ForbiddenError("COURSE_MANAGE_ALL");
    }
    const data = {
      passRate: input.passRate ?? null,
      maxAttempts: wantsAttempts,
      shuffleQuestions: input.shuffleQuestions,
      shuffleChoices: input.shuffleChoices,
    };
    const quiz = existing
      ? await tx.quiz.update({ where: { id: existing.id }, data })
      : await tx.quiz.create({ data: { sectionId, ...data } });
    await tx.question.deleteMany({ where: { quizId: quiz.id } });
    for (const [i, q] of input.questions.entries()) {
      const question = await tx.question.create({
        data: {
          quizId: quiz.id,
          ...(q.key ? { questionKey: q.key } : {}),
          position: i,
          kind: q.kind,
          text: q.text,
        },
      });
      await tx.choice.createMany({
        data: q.choices.map((c, j) => ({
          questionId: question.id,
          position: j,
          text: c.text,
          isCorrect: c.isCorrect,
        })),
      });
    }
    await tx.course.update({
      where: { id: courseId },
      data: { updatedAt: new Date() },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "QUIZ_SAVED",
        entityType: "Quiz",
        entityId: quiz.id,
        metadata: { courseId, sectionId, questions: input.questions.length },
      },
      tx,
    );
    return quiz.id;
  });
  return toDefinition(quizId);
}

export async function deleteQuiz(
  authz: AuthorizedUser,
  courseId: string,
  sectionId: string,
): Promise<void> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  await prisma.$transaction(async (tx) => {
    const version = await loadEditableVersion(tx, courseId);
    if (!version.sections.some((s) => s.id === sectionId))
      throw new NotFoundError();
    const quiz = await tx.quiz.findUnique({ where: { sectionId } });
    if (!quiz) throw new NotFoundError();
    await tx.quiz.delete({ where: { id: quiz.id } });
    await writeAudit(
      {
        actorId: authz.id,
        action: "QUIZ_DELETED",
        entityType: "Quiz",
        entityId: quiz.id,
        metadata: { courseId, sectionId },
      },
      tx,
    );
  });
}
