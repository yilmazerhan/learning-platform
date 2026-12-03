/**
 * Taking a quiz. The server decides everything that matters: who is taking it
 * (the session), whether the quiz is open (the section state), the order of
 * questions, the score and the pass (never read from the request). The right
 * answers leave the server only after a pass.
 */
import { randomInt } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import {
  NotFoundError,
  NotReadyError,
  WorkflowError,
} from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import type { AuthorizedUser } from "@/modules/authorization";
import { applySectionEvent } from "./section";
import { getDefaultMaxAttempts } from "./settings";
import { eventForAttempt } from "./state-machine";
import type {
  AttemptDto,
  AttemptResultDto,
  SectionQuizStatusDto,
} from "./types";
import type { SubmitInput } from "./validation";

type Tx = Prisma.TransactionClient;
type Layout = { questionId: string; choiceIds: string[] }[];

function shuffled<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function loadQuiz(db: Tx | typeof prisma, quizId: string) {
  const quiz = await db.quiz.findUnique({
    where: { id: quizId },
    include: {
      section: {
        select: {
          id: true,
          versionId: true,
          version: { select: { passRate: true } },
        },
      },
      questions: {
        orderBy: { position: "asc" },
        include: { choices: { orderBy: { position: "asc" } } },
      },
    },
  });
  if (!quiz) throw new NotFoundError();
  return quiz;
}

async function limits(quiz: {
  passRate: number | null;
  maxAttempts: number | null;
  section: { version: { passRate: number } };
}) {
  return {
    passRate: quiz.passRate ?? quiz.section.version.passRate,
    maxAttempts: quiz.maxAttempts ?? (await getDefaultMaxAttempts()),
  };
}

function asLayout(json: unknown): Layout {
  return Array.isArray(json) ? (json as Layout) : [];
}

function present(
  attempt: {
    id: string;
    quizId: string;
    attemptNo: number;
    cycle: number;
    startedAt: Date;
    layout: unknown;
  },
  quiz: Awaited<ReturnType<typeof loadQuiz>>,
  lim: { passRate: number; maxAttempts: number },
): AttemptDto {
  const byId = new Map(quiz.questions.map((q) => [q.id, q]));
  return {
    id: attempt.id,
    quizId: attempt.quizId,
    attemptNo: attempt.attemptNo,
    maxAttempts: lim.maxAttempts,
    passRate: lim.passRate,
    cycle: attempt.cycle,
    startedAt: attempt.startedAt.toISOString(),
    questions: asLayout(attempt.layout).flatMap((entry) => {
      const q = byId.get(entry.questionId);
      if (!q) return [];
      const choices = new Map(q.choices.map((c) => [c.id, c]));
      return [
        {
          id: q.id,
          kind: q.kind,
          text: q.text,
          choices: entry.choiceIds.flatMap((id) => {
            const c = choices.get(id);
            return c ? [{ id: c.id, text: c.text }] : []; // no isCorrect, ever
          }),
        },
      ];
    }),
  };
}

/** The enrollment (not cancelled, course not archived) that gives this person access to the quiz's version, or 404. */
async function enrollmentFor(
  db: Tx | typeof prisma,
  userId: string,
  versionId: string,
) {
  const e = await db.enrollment.findFirst({
    where: {
      userId,
      versionId,
      status: { in: ["ACTIVE", "COMPLETED"] },
      course: { status: "ACTIVE" },
    },
    select: { id: true },
  });
  if (!e) throw new NotFoundError();
  return e;
}

/** Opens an attempt, or returns the one already open. Only while the section is OPEN. */
export async function startAttempt(
  authz: AuthorizedUser,
  quizId: string,
): Promise<AttemptDto> {
  const quiz = await loadQuiz(prisma, quizId);
  const enrollment = await enrollmentFor(
    prisma,
    authz.id,
    quiz.section.versionId,
  );
  const lim = await limits(quiz);

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Enrollment" WHERE id = ${enrollment.id}::uuid FOR UPDATE`;
    const section = await tx.sectionProgress.findUnique({
      where: {
        enrollmentId_sectionId: {
          enrollmentId: enrollment.id,
          sectionId: quiz.section.id,
        },
      },
    });
    const state = section?.state ?? "LOCKED";
    if (state !== "OPEN") {
      throw new WorkflowError(
        {
          LOCKED: "Önce bölümdeki tüm videoları izleyin.",
          REWATCH: "Bölümün videolarını yeniden izlemeniz gerekiyor.",
          PASSED: "Bu sınavı zaten geçtiniz.",
          OPEN: "",
        }[state],
        "INVALID_TRANSITION",
      );
    }
    const cycle = section?.cycle ?? 1;
    const open = await tx.quizAttempt.findFirst({
      where: { enrollmentId: enrollment.id, quizId, submittedAt: null },
    });
    if (open) return present(open, quiz, lim);

    const used = await tx.quizAttempt.count({
      where: {
        enrollmentId: enrollment.id,
        quizId,
        cycle,
        submittedAt: { not: null },
      },
    });
    if (used >= lim.maxAttempts) {
      throw new WorkflowError("Deneme hakkınız bitti.", "INVALID_TRANSITION");
    }
    const questions = quiz.shuffleQuestions
      ? shuffled(quiz.questions)
      : quiz.questions;
    const layout: Layout = questions.map((q) => ({
      questionId: q.id,
      // A true/false pair keeps its natural order.
      choiceIds: (quiz.shuffleChoices && q.kind !== "TRUE_FALSE"
        ? shuffled(q.choices)
        : q.choices
      ).map((c) => c.id),
    }));
    const attempt = await tx.quizAttempt.create({
      data: {
        enrollmentId: enrollment.id,
        userId: authz.id,
        quizId,
        cycle,
        attemptNo: used + 1,
        layout,
      },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "QUIZ_ATTEMPT_STARTED",
        entityType: "QuizAttempt",
        entityId: attempt.id,
        metadata: { quizId, cycle, attemptNo: attempt.attemptNo },
      },
      tx,
    );
    return present(attempt, quiz, lim);
  });
}

/** An open attempt (to resume it) — never someone else's. */
export async function getOpenAttempt(
  authz: AuthorizedUser,
  attemptId: string,
): Promise<AttemptDto> {
  const attempt = await prisma.quizAttempt.findFirst({
    where: { id: attemptId, userId: authz.id, submittedAt: null },
  });
  if (!attempt) throw new NotFoundError();
  const quiz = await loadQuiz(prisma, attempt.quizId);
  return present(attempt, quiz, await limits(quiz));
}

/** Scores an attempt, records it, and moves the section on. */
export async function submitAttempt(
  authz: AuthorizedUser,
  attemptId: string,
  input: SubmitInput,
  now: Date = new Date(),
): Promise<AttemptResultDto> {
  const found = await prisma.quizAttempt.findFirst({
    where: { id: attemptId, userId: authz.id },
    select: { id: true, quizId: true, enrollmentId: true },
  });
  if (!found) throw new NotFoundError(); // someone else's attempt looks like no attempt
  const quiz = await loadQuiz(prisma, found.quizId);
  const lim = await limits(quiz);

  return prisma.$transaction(async (tx) => {
    // Enrollment first, then the attempt (the order startAttempt and
    // recordWatch use too): two quizzes submitted together are serialized, so
    // the last one to pass sees the other as PASSED and completes the course.
    await tx.$queryRaw`SELECT id FROM "Enrollment" WHERE id = ${found.enrollmentId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "QuizAttempt" WHERE id = ${attemptId}::uuid FOR UPDATE`;
    const attempt = await tx.quizAttempt.findUniqueOrThrow({
      where: { id: attemptId },
    });
    const live = await tx.enrollment.findFirst({
      where: {
        id: attempt.enrollmentId,
        status: "ACTIVE",
        course: { status: "ACTIVE" },
      },
      select: { id: true },
    });
    if (!live) throw new NotFoundError();
    if (attempt.submittedAt) {
      throw new WorkflowError("Bu deneme zaten gönderildi.", "ALREADY_DECIDED");
    }

    // Only questions of this quiz, only choices of that question, each at most once.
    const byQuestion = new Map(quiz.questions.map((q) => [q.id, q]));
    const picked = new Map<string, Set<string>>();
    for (const a of input.answers) {
      const q = byQuestion.get(a.questionId);
      const valid =
        q !== undefined &&
        a.choiceIds.every((id) => q.choices.some((c) => c.id === id));
      const single = q?.kind !== "MULTI";
      if (
        !valid ||
        picked.has(a.questionId) ||
        new Set(a.choiceIds).size !== a.choiceIds.length ||
        (single && a.choiceIds.length > 1)
      ) {
        throw new NotReadyError("Cevaplar geçersiz.", [
          {
            field: "answers",
            message:
              "Bir soru yalnızca kendi şıklarından, geçerli sayıda seçilebilir.",
          },
        ]);
      }
      picked.set(a.questionId, new Set(a.choiceIds));
    }

    const perQuestion = quiz.questions.map((q) => {
      const right = new Set(
        q.choices.filter((c) => c.isCorrect).map((c) => c.id),
      );
      const given = picked.get(q.id) ?? new Set<string>();
      const correct =
        right.size === given.size && [...right].every((id) => given.has(id));
      return { questionId: q.id, correct };
    });
    const total = quiz.questions.length;
    const correctCount = perQuestion.filter((p) => p.correct).length;
    const scorePercent = Math.round((correctCount / total) * 10_000) / 100;
    const passed = scorePercent >= lim.passRate;

    await tx.quizAttempt.update({
      where: { id: attemptId },
      data: {
        submittedAt: now,
        scorePercent,
        passed,
        answers: [...picked].map(([questionId, ids]) => ({
          questionId,
          choiceIds: [...ids],
        })),
      },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "QUIZ_ATTEMPT_SUBMITTED",
        entityType: "QuizAttempt",
        entityId: attemptId,
        metadata: {
          quizId: attempt.quizId,
          cycle: attempt.cycle,
          attemptNo: attempt.attemptNo,
          scorePercent,
          passed,
        },
      },
      tx,
    );

    const event = eventForAttempt({
      passed,
      attemptNo: attempt.attemptNo,
      maxAttempts: lim.maxAttempts,
    });
    const transition = event
      ? await applySectionEvent(tx, {
          enrollmentId: attempt.enrollmentId,
          sectionId: quiz.section.id,
          event,
          actorId: authz.id,
          now,
        })
      : null;
    const sectionState = transition?.state ?? "OPEN";

    return {
      attemptId,
      attemptNo: attempt.attemptNo,
      maxAttempts: lim.maxAttempts,
      attemptsLeft: Math.max(0, lim.maxAttempts - attempt.attemptNo),
      scorePercent,
      passed,
      correctCount,
      total,
      passRate: lim.passRate,
      // Which answers were wrong would tell a failing learner what is right:
      // show it only once the quiz is passed or the attempts are used up.
      perQuestion:
        passed || attempt.attemptNo >= lim.maxAttempts ? perQuestion : null,
      correctAnswers: passed
        ? quiz.questions.map((q) => ({
            questionId: q.id,
            choiceIds: q.choices.filter((c) => c.isCorrect).map((c) => c.id),
          }))
        : null,
      sectionState,
      rewatchRequired: sectionState === "REWATCH",
      courseCompleted: transition?.courseCompleted ?? false,
    };
  });
}

/** Per-section quiz facts for the learning screen. */
export async function quizStatuses(
  enrollmentId: string,
  sections: { id: string; cycle: number }[],
): Promise<Map<string, SectionQuizStatusDto>> {
  const quizzes = await prisma.quiz.findMany({
    where: { sectionId: { in: sections.map((s) => s.id) } },
    include: {
      section: { select: { version: { select: { passRate: true } } } },
      _count: { select: { questions: true } },
    },
  });
  const attempts = await prisma.quizAttempt.findMany({
    where: { enrollmentId, quizId: { in: quizzes.map((q) => q.id) } },
    orderBy: { startedAt: "asc" },
  });
  const out = new Map<string, SectionQuizStatusDto>();
  for (const q of quizzes) {
    const cycle = sections.find((s) => s.id === q.sectionId)?.cycle ?? 1;
    const lim = await limits(q);
    const mine = attempts.filter((a) => a.quizId === q.id);
    const inCycle = mine.filter((a) => a.cycle === cycle && a.submittedAt);
    const submitted = mine.filter((a) => a.submittedAt);
    out.set(q.sectionId, {
      quizId: q.id,
      questionCount: q._count.questions,
      passRate: lim.passRate,
      maxAttempts: lim.maxAttempts,
      cycle,
      attemptsUsed: inCycle.length,
      attemptsLeft: Math.max(0, lim.maxAttempts - inCycle.length),
      openAttemptId: mine.find((a) => !a.submittedAt)?.id ?? null,
      lastScore: submitted.at(-1)?.scorePercent ?? null,
    });
  }
  return out;
}
