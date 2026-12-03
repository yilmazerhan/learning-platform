import { z } from "zod";

const choice = z
  .object({
    text: z.string().trim().min(1, "Şık boş olamaz.").max(500),
    isCorrect: z.boolean(),
  })
  .strict();

const question = z
  .object({
    /** The question's stable key when it already exists, so versions can be compared. */
    key: z.string().uuid().optional(),
    kind: z.enum(["SINGLE", "MULTI", "TRUE_FALSE"]),
    text: z.string().trim().min(1, "Soru metni boş olamaz.").max(1000),
    choices: z.array(choice).min(2).max(10),
  })
  .strict()
  .superRefine((q, ctx) => {
    const correct = q.choices.filter((c) => c.isCorrect).length;
    const texts = q.choices.map((c) => c.text.toLocaleLowerCase("tr"));
    if (new Set(texts).size !== texts.length) {
      ctx.addIssue({
        code: "custom",
        path: ["choices"],
        message: "Şıklar birbirinden farklı olmalı.",
      });
    }
    if (q.kind === "TRUE_FALSE" && q.choices.length !== 2) {
      ctx.addIssue({
        code: "custom",
        path: ["choices"],
        message: "Doğru/yanlış sorusunun iki şıkkı olur.",
      });
    }
    if ((q.kind === "SINGLE" || q.kind === "TRUE_FALSE") && correct !== 1) {
      ctx.addIssue({
        code: "custom",
        path: ["choices"],
        message: "Tek doğru şık işaretleyin.",
      });
    }
    if (q.kind === "MULTI" && correct < 1) {
      ctx.addIssue({
        code: "custom",
        path: ["choices"],
        message: "En az bir doğru şık işaretleyin.",
      });
    }
  });

export const quizSchema = z
  .object({
    /** Pass mark in percent; null = the course's default. */
    passRate: z.number().int().min(1).max(100).nullable().optional(),
    /** Attempts per cycle; null = the system default. Admin only. */
    maxAttempts: z.number().int().min(1).max(20).nullable().optional(),
    shuffleQuestions: z.boolean().default(false),
    shuffleChoices: z.boolean().default(false),
    questions: z.array(question).min(1, "En az bir soru ekleyin.").max(100),
  })
  .strict();
export type QuizInput = z.infer<typeof quizSchema>;

/**
 * What a learner may send when finishing an attempt: which choices they picked
 * for which question. There is no score, no user and no result field; the
 * server computes all of them.
 */
export const submitSchema = z
  .object({
    answers: z
      .array(
        z
          .object({
            questionId: z.string().uuid(),
            choiceIds: z.array(z.string().uuid()).max(10),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();
export type SubmitInput = z.infer<typeof submitSchema>;

export const defaultAttemptsSchema = z
  .object({ maxAttempts: z.number().int().min(1).max(20) })
  .strict();

export type DefaultAttemptsInput = z.infer<typeof defaultAttemptsSchema>;
