import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import {
  ConflictError,
  NotFoundError,
  NotReadyError,
  WorkflowError,
} from "@/server/http/handler";
import { ForbiddenError } from "@/modules/authorization";
import {
  getDefaultMaxAttempts,
  getOpenAttempt,
  getQuizForEditor,
  quizSchema,
  saveQuiz,
  deleteQuiz,
  startAttempt,
  submitAttempt,
  submitSchema,
  updateQuizSettings,
  type AttemptDto,
  type QuizInput,
} from "@/modules/assessments";
import {
  addSection,
  compareVersions,
  getCourse,
  openDraftVersion,
  transitionVersion,
  createCourse,
  addLesson,
} from "@/modules/catalog";
import { enroll } from "@/modules/enrollment";
import { getLearning } from "@/modules/progress";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import {
  attachReadyVideo,
  cleanup,
  created,
  person,
  publishedCourse,
} from "../support/courses";
import { watchLessons } from "../support/watching";

let teacher: Awaited<ReturnType<typeof person>>;
let admin: Awaited<ReturnType<typeof person>>;

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  teacher = await person("INSTRUCTOR");
  admin = await person("ADMIN");
});
afterAll(async () => {
  await updateQuizSettings(admin.authz, { maxAttempts: 3 });
  await cleanup();
  await prisma.$disconnect();
});

const choices = (...texts: [string, boolean][]) =>
  texts.map(([text, isCorrect]) => ({ text, isCorrect }));
const single = (text = "Soru", right = 0): QuizInput["questions"][number] => ({
  kind: "SINGLE",
  text,
  choices: [0, 1, 2].map((i) => ({ text: `Şık ${i}`, isCorrect: i === right })),
});

interface Setup {
  learner: Awaited<ReturnType<typeof person>>;
  course: Awaited<ReturnType<typeof publishedCourse>>;
  lessons: string[];
  quizIds: string[];
  /** Unlocks every section by watching all videos. */
  unlock: () => Promise<void>;
}

/** A published course (each section: one 100 s lesson and a quiz) with a learner enrolled. */
async function setup(
  opts: {
    sections?: number;
    passRate?: number | null;
    maxAttempts?: number | null;
    quiz?: boolean;
  } = {},
): Promise<Setup> {
  const course = await publishedCourse(
    teacher.authz,
    `Sınav ${randomUUID().slice(0, 6)}`,
    {
      outline: Array.from({ length: opts.sections ?? 1 }, () => 1),
      lessonDurationSec: 100,
      quiz: opts.quiz,
      quizPassRate: opts.passRate ?? 60,
      quizMaxAttempts: opts.maxAttempts,
      quizAuthz: opts.maxAttempts === undefined ? undefined : admin.authz,
    },
  );
  const learner = await person("PARTICIPANT");
  await enroll(learner.authz, course.id);
  const view = await getLearning(learner.authz, course.id);
  const lessons = view.sections.flatMap((s) => s.lessons.map((l) => l.id));
  const quizIds = view.sections.flatMap((s) => (s.quiz ? [s.quiz.quizId] : []));
  return {
    learner,
    course,
    lessons,
    quizIds,
    unlock: () => watchLessons(learner.authz, lessons),
  };
}

/** The ids of the right choice of each question, read from the database like an answer key. */
async function key(quizId: string) {
  const qs = await prisma.question.findMany({
    where: { quizId },
    include: { choices: true },
    orderBy: { position: "asc" },
  });
  return qs.map((q) => ({
    questionId: q.id,
    right: q.choices.filter((c) => c.isCorrect).map((c) => c.id),
    wrong: q.choices.filter((c) => !c.isCorrect).map((c) => c.id),
  }));
}
const answerAll = (k: Awaited<ReturnType<typeof key>>, rightCount: number) =>
  k.map((q, i) => ({
    questionId: q.questionId,
    choiceIds: i < rightCount ? q.right : [q.wrong[0]],
  }));

describe("writing a quiz", () => {
  it("accepts well-formed questions of all three kinds", () => {
    const ok = quizSchema.safeParse({
      questions: [
        single(),
        {
          kind: "MULTI",
          text: "Birkaç",
          choices: choices(["a", true], ["b", true], ["c", false]),
        },
        {
          kind: "TRUE_FALSE",
          text: "Mi?",
          choices: choices(["Doğru", true], ["Yanlış", false]),
        },
      ],
    });
    expect(ok.success).toBe(true);
  });

  it("refuses malformed questions", () => {
    const bad = (q: unknown) =>
      quizSchema.safeParse({ questions: [q] }).success;
    expect(
      bad({
        kind: "SINGLE",
        text: "x",
        choices: choices(["a", true], ["b", true]),
      }),
    ).toBe(false); // two right
    expect(
      bad({
        kind: "SINGLE",
        text: "x",
        choices: choices(["a", false], ["b", false]),
      }),
    ).toBe(false); // none right
    expect(
      bad({
        kind: "MULTI",
        text: "x",
        choices: choices(["a", false], ["b", false]),
      }),
    ).toBe(false);
    expect(
      bad({
        kind: "TRUE_FALSE",
        text: "x",
        choices: choices(["a", true], ["b", false], ["c", false]),
      }),
    ).toBe(false);
    expect(
      bad({ kind: "SINGLE", text: "x", choices: choices(["a", true]) }),
    ).toBe(false); // one choice
    expect(
      bad({
        kind: "SINGLE",
        text: "x",
        choices: choices(["a", true], ["A", false]),
      }),
    ).toBe(false); // same text
    expect(
      bad({
        kind: "SINGLE",
        text: "  ",
        choices: choices(["a", true], ["b", false]),
      }),
    ).toBe(false);
    expect(quizSchema.safeParse({ questions: [] }).success).toBe(false);
    expect(
      quizSchema.safeParse({ questions: [single()], passRate: 0 }).success,
    ).toBe(false);
    expect(
      quizSchema.safeParse({ questions: [single()], passRate: 101 }).success,
    ).toBe(false);
    expect(
      quizSchema.safeParse({ questions: [single()], extra: 1 }).success,
    ).toBe(false);
  });

  it("is saved, read back with its right answers, and replaced as a whole", async () => {
    const course = await createCourse(teacher.authz, { title: "Yazım" });
    created.courses.push(course.id);
    const withSection = await addSection(teacher.authz, course.id, {
      title: "B",
    });
    const sectionId = withSection.sections[0].id;
    expect(
      await getQuizForEditor(teacher.authz, course.id, sectionId),
    ).toBeNull();

    const saved = await saveQuiz(teacher.authz, course.id, sectionId, {
      questions: [single("Birinci", 1), single("İkinci", 2)],
      shuffleQuestions: true,
      shuffleChoices: false,
      passRate: 70,
    });
    expect(saved).toMatchObject({
      passRate: 70,
      effectivePassRate: 70,
      shuffleQuestions: true,
    });
    expect(saved.questions[0].choices.map((c) => c.isCorrect)).toEqual([
      false,
      true,
      false,
    ]);

    const again = await saveQuiz(teacher.authz, course.id, sectionId, {
      questions: [{ ...single("Yalnız bu"), key: saved.questions[0].key }],
      shuffleQuestions: false,
      shuffleChoices: false,
    });
    expect(again.questions).toHaveLength(1);
    expect(again.questions[0].key).toBe(saved.questions[0].key);
    expect(again.passRate).toBeNull();
    expect(again.effectivePassRate).toBe(80); // the course default
    expect(
      (await getCourse(teacher.authz, course.id)).sections[0].quiz,
    ).toMatchObject({ questionCount: 1 });

    await deleteQuiz(teacher.authz, course.id, sectionId);
    expect(
      await getQuizForEditor(teacher.authz, course.id, sectionId),
    ).toBeNull();
  });

  it("belongs to the course's instructors", async () => {
    const outsider = await person("INSTRUCTOR");
    const learner = await person("PARTICIPANT");
    const course = await createCourse(teacher.authz, { title: "Başkasının" });
    created.courses.push(course.id);
    const sectionId = (
      await addSection(teacher.authz, course.id, { title: "B" })
    ).sections[0].id;
    const input = {
      questions: [single()],
      shuffleQuestions: false,
      shuffleChoices: false,
    };
    await expect(
      saveQuiz(outsider.authz, course.id, sectionId, input),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      saveQuiz(learner.authz, course.id, sectionId, input),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      getQuizForEditor(learner.authz, course.id, sectionId),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // A section of another course is not this course's.
    const other = await createCourse(teacher.authz, { title: "Öteki" });
    created.courses.push(other.id);
    await expect(
      saveQuiz(teacher.authz, other.id, sectionId, input),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("only an admin changes the number of attempts", async () => {
    const course = await createCourse(teacher.authz, { title: "Deneme hakkı" });
    created.courses.push(course.id);
    const sectionId = (
      await addSection(teacher.authz, course.id, { title: "B" })
    ).sections[0].id;
    const base = {
      questions: [single()],
      shuffleQuestions: false,
      shuffleChoices: false,
    };
    await expect(
      saveQuiz(teacher.authz, course.id, sectionId, {
        ...base,
        maxAttempts: 5,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      (
        await saveQuiz(admin.authz, course.id, sectionId, {
          ...base,
          maxAttempts: 5,
        })
      ).effectiveMaxAttempts,
    ).toBe(5);
    // The instructor can edit the questions and leave the number as it is…
    expect(
      (await saveQuiz(teacher.authz, course.id, sectionId, base)).maxAttempts,
    ).toBe(5);
    // …but not touch it.
    await expect(
      saveQuiz(teacher.authz, course.id, sectionId, {
        ...base,
        maxAttempts: 2,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      saveQuiz(teacher.authz, course.id, sectionId, {
        ...base,
        maxAttempts: null,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("the system default is an admin setting", async () => {
    expect(await getDefaultMaxAttempts()).toBe(3);
    await expect(
      updateQuizSettings(teacher.authz, { maxAttempts: 5 }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await updateQuizSettings(admin.authz, { maxAttempts: 4 });
    expect(await getDefaultMaxAttempts()).toBe(4);
    await updateQuizSettings(admin.authz, { maxAttempts: 3 });
  });

  it("cannot be changed once the version is published, and is needed to publish", async () => {
    const noQuiz = await createCourse(teacher.authz, { title: "Sınavsız" });
    created.courses.push(noQuiz.id);
    let c = await addSection(teacher.authz, noQuiz.id, { title: "Bölüm A" });
    c = await addLesson(teacher.authz, noQuiz.id, c.sections[0].id, {
      title: "D",
    });
    await attachReadyVideo(teacher.user.id, c.sections[0].lessons[0].id);
    c = await getCourse(teacher.authz, noQuiz.id);
    const err = await transitionVersion(teacher.authz, c.id, {
      action: "PUBLISH",
      versionId: c.version.id,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(NotReadyError);
    expect(err.details.map((d: { message: string }) => d.message)).toContain(
      '"Bölüm A" bölümünde sınav yok.',
    );

    const live = await publishedCourse(teacher.authz, "Yayında sınav");
    const sectionId = live.sections[0].id;
    const input = {
      questions: [single()],
      shuffleQuestions: false,
      shuffleChoices: false,
    };
    await expect(
      saveQuiz(teacher.authz, live.id, sectionId, input),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      deleteQuiz(teacher.authz, live.id, sectionId),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("is copied into a new draft with the same question keys, and the comparison sees edits", async () => {
    const live = await publishedCourse(teacher.authz, "Sürümlü sınav");
    await openDraftVersion(teacher.authz, live.id);
    const draft = await getCourse(teacher.authz, live.id);
    const sectionId = draft.sections[0].id;
    const copy = await getQuizForEditor(teacher.authz, live.id, sectionId);
    expect(copy?.questions.map((q) => q.text)).toEqual(["Soru 1", "Soru 2"]);
    expect((await compareVersions(teacher.authz, live.id)).questions).toEqual({
      added: [],
      removed: [],
      changed: [],
    });

    const [first] = copy?.questions ?? [];
    await saveQuiz(teacher.authz, live.id, sectionId, {
      passRate: 90,
      shuffleQuestions: false,
      shuffleChoices: false,
      questions: [
        { ...single("Soru 1 (yeni)"), key: first.key },
        single("Eklenen"),
      ],
    });
    const diff = await compareVersions(teacher.authz, live.id);
    expect(diff.questions.changed).toEqual([
      {
        text: "Soru 1 (yeni)",
        changes: [
          'Soru: "Soru 1" → "Soru 1 (yeni)"',
          "Şıklar veya doğru cevap değişti",
        ],
      },
    ]);
    expect(diff.questions.added.map((q) => q.text)).toEqual(["Eklenen"]);
    expect(diff.questions.removed.map((q) => q.text)).toEqual(["Soru 2"]);
    expect(diff.quizSettings[0].changes[0]).toContain(
      "Geçme yüzdesi: kurs varsayılanı → 90",
    );
    // The live version's quiz is untouched.
    const liveQuiz = await prisma.quiz.findFirstOrThrow({
      where: { section: { version: { id: live.version.id } } },
      include: { questions: true },
    });
    expect(liveQuiz.questions).toHaveLength(2);
  });
});

describe("opening a quiz", () => {
  it("is shut until the section's videos are watched", async () => {
    const s = await setup();
    await expect(
      startAttempt(s.learner.authz, s.quizIds[0]),
    ).rejects.toBeInstanceOf(WorkflowError);
    await s.unlock();
    expect((await startAttempt(s.learner.authz, s.quizIds[0])).attemptNo).toBe(
      1,
    );
  });

  it("never sends a right answer with the questions", async () => {
    const s = await setup();
    await s.unlock();
    const attempt = await startAttempt(s.learner.authz, s.quizIds[0]);
    const text = JSON.stringify(attempt);
    expect(text).not.toMatch(/isCorrect|correct|right/i);
    expect(
      attempt.questions.every((q) =>
        q.choices.every((c) => Object.keys(c).sort().join() === "id,text"),
      ),
    ).toBe(true);
    // Nor on resuming it, nor in the learning view.
    expect(
      JSON.stringify(await getOpenAttempt(s.learner.authz, attempt.id)),
    ).not.toMatch(/isCorrect|correct/i);
    expect(
      JSON.stringify(await getLearning(s.learner.authz, s.course.id)),
    ).not.toMatch(/isCorrect|correctAnswers/i);
  });

  it("allows one open attempt: asking again returns it, even from two places at once", async () => {
    const s = await setup();
    await s.unlock();
    const [a, b] = await Promise.all([
      startAttempt(s.learner.authz, s.quizIds[0]),
      startAttempt(s.learner.authz, s.quizIds[0]),
    ]);
    expect(a.id).toBe(b.id);
    expect(
      await prisma.quizAttempt.count({ where: { userId: s.learner.user.id } }),
    ).toBe(1);
  });

  it("belongs to the person who started it", async () => {
    const s = await setup();
    await s.unlock();
    const attempt = await startAttempt(s.learner.authz, s.quizIds[0]);
    const thief = await person("PARTICIPANT");
    await enroll(thief.authz, s.course.id);
    await expect(
      getOpenAttempt(thief.authz, attempt.id),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      submitAttempt(thief.authz, attempt.id, { answers: [] }),
    ).rejects.toBeInstanceOf(NotFoundError);
    // Not enrolled at all: no quiz either.
    const stranger = await person("PARTICIPANT");
    await expect(
      startAttempt(stranger.authz, s.quizIds[0]),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(
      (
        await prisma.quizAttempt.findUniqueOrThrow({
          where: { id: attempt.id },
        })
      ).submittedAt,
    ).toBeNull();
  });

  it("shuffles questions and choices only when asked", async () => {
    const questions = Array.from({ length: 12 }, (_, i) => single(`S${i}`));
    const fresh = await createCourse(teacher.authz, {
      title: `Karışık2 ${randomUUID().slice(0, 6)}`,
    });
    created.courses.push(fresh.id);
    let c = await addSection(teacher.authz, fresh.id, { title: "B" });
    c = await addLesson(teacher.authz, fresh.id, c.sections[0].id, {
      title: "D",
    });
    await attachReadyVideo(teacher.user.id, c.sections[0].lessons[0].id, 100);
    await saveQuiz(teacher.authz, fresh.id, c.sections[0].id, {
      questions,
      shuffleQuestions: true,
      shuffleChoices: true,
      passRate: 1,
    });
    c = await getCourse(teacher.authz, fresh.id);
    await transitionVersion(teacher.authz, fresh.id, {
      action: "PUBLISH",
      versionId: c.version.id,
    });

    const orders = new Set<string>();
    const choiceOrders = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const learner = await person("PARTICIPANT");
      await enroll(learner.authz, fresh.id);
      const view = await getLearning(learner.authz, fresh.id);
      await watchLessons(
        learner.authz,
        view.sections.flatMap((s) => s.lessons.map((l) => l.id)),
      );
      const a: AttemptDto = await startAttempt(
        learner.authz,
        view.sections[0].quiz?.quizId ?? "",
      );
      orders.add(a.questions.map((q) => q.text).join());
      choiceOrders.add(
        a.questions.map((q) => q.choices.map((x) => x.text).join()).join("|"),
      );
      expect(a.questions).toHaveLength(12);
    }
    expect(orders.size).toBeGreaterThan(1);
    expect(choiceOrders.size).toBeGreaterThan(1);
  }, 120_000);
});

describe("scoring", () => {
  async function opened(passRate = 50) {
    const course = await createCourse(teacher.authz, {
      title: `Puan ${randomUUID().slice(0, 6)}`,
    });
    created.courses.push(course.id);
    let c = await addSection(teacher.authz, course.id, { title: "B" });
    c = await addLesson(teacher.authz, course.id, c.sections[0].id, {
      title: "D",
    });
    await attachReadyVideo(teacher.user.id, c.sections[0].lessons[0].id, 100);
    await saveQuiz(teacher.authz, course.id, c.sections[0].id, {
      passRate,
      shuffleQuestions: false,
      shuffleChoices: false,
      questions: [
        single("tek"),
        {
          kind: "MULTI",
          text: "çok",
          choices: choices(["a", true], ["b", true], ["c", false]),
        },
        {
          kind: "TRUE_FALSE",
          text: "d/y",
          choices: choices(["Doğru", false], ["Yanlış", true]),
        },
        single("dördüncü"),
      ],
    });
    c = await getCourse(teacher.authz, course.id);
    await transitionVersion(teacher.authz, course.id, {
      action: "PUBLISH",
      versionId: c.version.id,
    });
    const learner = await person("PARTICIPANT");
    await enroll(learner.authz, course.id);
    const view = await getLearning(learner.authz, course.id);
    await watchLessons(
      learner.authz,
      view.sections.flatMap((s) => s.lessons.map((l) => l.id)),
    );
    const quizId = view.sections[0].quiz?.quizId ?? "";
    return {
      learner,
      course,
      quizId,
      k: await key(quizId),
      attempt: await startAttempt(learner.authz, quizId),
    };
  }

  it("counts a question right only when exactly the right choices are picked", async () => {
    const o = await opened();
    // 1: right; 2 (multi): only one of two right → wrong; 3: right; 4: left blank.
    const answers = [
      { questionId: o.k[0].questionId, choiceIds: o.k[0].right },
      { questionId: o.k[1].questionId, choiceIds: [o.k[1].right[0]] },
      { questionId: o.k[2].questionId, choiceIds: o.k[2].right },
    ];
    const r = await submitAttempt(o.learner.authz, o.attempt.id, { answers });
    expect(r.perQuestion?.map((p) => p.correct)).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect(r).toMatchObject({
      correctCount: 2,
      total: 4,
      scorePercent: 50,
      passed: true,
    });
  });

  it("a multi-choice question wants every right choice and no wrong one", async () => {
    const o = await opened();
    const extra = o.k[1].right.concat(o.k[1].wrong);
    const r = await submitAttempt(o.learner.authz, o.attempt.id, {
      answers: [{ questionId: o.k[1].questionId, choiceIds: extra }],
    });
    // Failed with attempts left: only the score is shown (no per-question
    // verdicts), so the multi-choice rule is checked through the score.
    expect(r.perQuestion).toBeNull();
    expect(r.correctCount).toBe(0);
    const o2 = await opened();
    const exact = await submitAttempt(o2.learner.authz, o2.attempt.id, {
      answers: [
        {
          questionId: o2.k[1].questionId,
          choiceIds: [...o2.k[1].right].reverse(),
        },
      ],
    });
    expect(exact.perQuestion).toBeNull();
    expect(exact.correctCount).toBe(1);
  });

  it("passes at exactly the pass mark and fails just under it", async () => {
    const at50 = await opened(50);
    expect(
      (
        await submitAttempt(at50.learner.authz, at50.attempt.id, {
          answers: answerAll(at50.k, 2),
        })
      ).passed,
    ).toBe(true);
    const at75 = await opened(75);
    expect(
      (
        await submitAttempt(at75.learner.authz, at75.attempt.id, {
          answers: answerAll(at75.k, 2),
        })
      ).passed,
    ).toBe(false);
    const full = await opened(75);
    const r = await submitAttempt(full.learner.authz, full.attempt.id, {
      answers: answerAll(full.k, 3),
    });
    expect(r).toMatchObject({ scorePercent: 75, passed: true });
  });

  it("shows the right answers only after a pass", async () => {
    const lose = await opened(100);
    const failed = await submitAttempt(lose.learner.authz, lose.attempt.id, {
      answers: answerAll(lose.k, 1),
    });
    expect(failed.passed).toBe(false);
    expect(failed.correctAnswers).toBeNull();
    expect(JSON.stringify(failed)).not.toMatch(/isCorrect/);
    const win = await opened(100);
    const passed = await submitAttempt(win.learner.authz, win.attempt.id, {
      answers: answerAll(win.k, 4),
    });
    expect(passed.correctAnswers).toHaveLength(4);
  });

  it("ignores a score or pass the request tries to supply", () => {
    for (const extra of [
      { score: 100 },
      { scorePercent: 100 },
      { passed: true },
      { userId: randomUUID() },
      { attemptNo: 1 },
    ]) {
      expect(submitSchema.safeParse({ answers: [], ...extra }).success).toBe(
        false,
      );
    }
    expect(
      submitSchema.safeParse({
        answers: [{ questionId: randomUUID(), choiceIds: [], correct: true }],
      }).success,
    ).toBe(false);
  });

  it("refuses answers that do not fit the quiz", async () => {
    const o = await opened();
    const stray = randomUUID();
    const bad = (answers: { questionId: string; choiceIds: string[] }[]) =>
      submitAttempt(o.learner.authz, o.attempt.id, { answers });
    await expect(
      bad([{ questionId: stray, choiceIds: [] }]),
    ).rejects.toBeInstanceOf(NotReadyError);
    await expect(
      bad([{ questionId: o.k[0].questionId, choiceIds: [stray] }]),
    ).rejects.toBeInstanceOf(NotReadyError);
    await expect(
      bad([{ questionId: o.k[0].questionId, choiceIds: [o.k[1].right[0]] }]),
    ).rejects.toBeInstanceOf(NotReadyError); // another question's choice
    await expect(
      bad([
        {
          questionId: o.k[0].questionId,
          choiceIds: [o.k[0].right[0], o.k[0].wrong[0]],
        },
      ]),
    ).rejects.toBeInstanceOf(NotReadyError); // two for a single
    await expect(
      bad([
        { questionId: o.k[0].questionId, choiceIds: o.k[0].right },
        { questionId: o.k[0].questionId, choiceIds: o.k[0].right },
      ]),
    ).rejects.toBeInstanceOf(NotReadyError);
    expect(
      (
        await prisma.quizAttempt.findUniqueOrThrow({
          where: { id: o.attempt.id },
        })
      ).submittedAt,
    ).toBeNull();
  });

  it("is final: a second submission is refused and cannot change the score", async () => {
    const o = await opened(100);
    const first = await submitAttempt(o.learner.authz, o.attempt.id, {
      answers: answerAll(o.k, 0),
    });
    await expect(
      submitAttempt(o.learner.authz, o.attempt.id, {
        answers: answerAll(o.k, 4),
      }),
    ).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
    const row = await prisma.quizAttempt.findUniqueOrThrow({
      where: { id: o.attempt.id },
    });
    expect(row.scorePercent).toBe(first.scorePercent);
    expect(row.passed).toBe(false);
  });

  it("two submissions at once score once", async () => {
    const o = await opened(100);
    const results = await Promise.allSettled([
      submitAttempt(o.learner.authz, o.attempt.id, {
        answers: answerAll(o.k, 4),
      }),
      submitAttempt(o.learner.authz, o.attempt.id, {
        answers: answerAll(o.k, 0),
      }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      await prisma.auditLog.count({
        where: { action: "QUIZ_ATTEMPT_SUBMITTED", entityId: o.attempt.id },
      }),
    ).toBe(1);
  });
});

describe("the attempt rule (TC6)", () => {
  async function failOnce(s: Setup, k: Awaited<ReturnType<typeof key>>) {
    const a = await startAttempt(s.learner.authz, s.quizIds[0]);
    return submitAttempt(s.learner.authz, a.id, { answers: answerAll(k, 0) });
  }

  it("three failures send the learner back to the videos; nothing opens until they are watched again", async () => {
    const s = await setup({ passRate: 100 });
    await s.unlock();
    const k = await key(s.quizIds[0]);

    const first = await failOnce(s, k);
    expect(first).toMatchObject({
      attemptNo: 1,
      attemptsLeft: 2,
      passed: false,
      rewatchRequired: false,
      sectionState: "OPEN",
    });
    const second = await failOnce(s, k);
    expect(second).toMatchObject({
      attemptNo: 2,
      attemptsLeft: 1,
      rewatchRequired: false,
    });
    const third = await failOnce(s, k);
    expect(third).toMatchObject({
      attemptNo: 3,
      attemptsLeft: 0,
      rewatchRequired: true,
      sectionState: "REWATCH",
    });

    await expect(
      startAttempt(s.learner.authz, s.quizIds[0]),
    ).rejects.toBeInstanceOf(WorkflowError);
    const view = await getLearning(s.learner.authz, s.course.id);
    expect(view.sections[0]).toMatchObject({ state: "REWATCH", cycle: 2 });
    expect(view.sections[0].lessons[0]).toMatchObject({
      completed: false,
      percent: 0,
    });
    expect(view.sections[0].quiz).toMatchObject({
      attemptsUsed: 0,
      attemptsLeft: 3,
      cycle: 2,
      lastScore: 0,
    });
    expect(
      await prisma.auditLog.count({
        where: {
          action: "SECTION_REWATCH_REQUIRED",
          actorId: s.learner.user.id,
        },
      }),
    ).toBe(1);

    // Half the videos is not enough.
    await expect(
      startAttempt(s.learner.authz, s.quizIds[0]),
    ).rejects.toBeInstanceOf(WorkflowError);

    await s.unlock(); // watch them again
    const reopened = await getLearning(s.learner.authz, s.course.id);
    expect(reopened.sections[0].state).toBe("OPEN");
    const fresh = await startAttempt(s.learner.authz, s.quizIds[0]);
    expect(fresh).toMatchObject({ attemptNo: 1, cycle: 2 });

    // The old cycle's attempts are all still there.
    const all = await prisma.quizAttempt.findMany({
      where: { userId: s.learner.user.id },
      orderBy: [{ cycle: "asc" }, { attemptNo: "asc" }],
    });
    expect(all.map((a) => `${a.cycle}.${a.attemptNo}`)).toEqual([
      "1.1",
      "1.2",
      "1.3",
      "2.1",
    ]);
  });

  it("a pass on the last attempt is a pass, not a rewatch", async () => {
    const s = await setup({ passRate: 100 });
    await s.unlock();
    const k = await key(s.quizIds[0]);
    await failOnce(s, k);
    await failOnce(s, k);
    const a = await startAttempt(s.learner.authz, s.quizIds[0]);
    const r = await submitAttempt(s.learner.authz, a.id, {
      answers: answerAll(k, k.length),
    });
    expect(r).toMatchObject({
      attemptNo: 3,
      passed: true,
      sectionState: "PASSED",
      rewatchRequired: false,
    });
  });

  it("after a pass the quiz stays closed", async () => {
    const s = await setup();
    await s.unlock();
    const k = await key(s.quizIds[0]);
    const a = await startAttempt(s.learner.authz, s.quizIds[0]);
    await submitAttempt(s.learner.authz, a.id, {
      answers: answerAll(k, k.length),
    });
    await expect(
      startAttempt(s.learner.authz, s.quizIds[0]),
    ).rejects.toBeInstanceOf(WorkflowError);
  });

  it("a quiz of one attempt sends the learner back after the first failure", async () => {
    const s = await setup({ passRate: 100, maxAttempts: 1 });
    await s.unlock();
    const r = await failOnce(s, await key(s.quizIds[0]));
    expect(r).toMatchObject({ attemptsLeft: 0, rewatchRequired: true });
    // The attempts are used up: now the per-question verdicts are shown.
    expect(r.perQuestion).not.toBeNull();
  });

  it("shows only the score after a failed attempt while attempts remain", async () => {
    const s = await setup({ passRate: 100, maxAttempts: 2 });
    await s.unlock();
    const r = await failOnce(s, await key(s.quizIds[0]));
    expect(r).toMatchObject({ passed: false, attemptsLeft: 1 });
    expect(r.perQuestion).toBeNull();
    expect(r.correctAnswers).toBeNull();
  });

  it("uses the system default when the quiz sets no number", async () => {
    await updateQuizSettings(admin.authz, { maxAttempts: 2 });
    try {
      const s = await setup({ passRate: 100 });
      await s.unlock();
      const k = await key(s.quizIds[0]);
      await failOnce(s, k);
      const r = await failOnce(s, k);
      expect(r).toMatchObject({ maxAttempts: 2, rewatchRequired: true });
    } finally {
      await updateQuizSettings(admin.authz, { maxAttempts: 3 });
    }
  });

  it("records the attempts and the state changes for the report", async () => {
    const s = await setup({ passRate: 100 });
    await s.unlock();
    const k = await key(s.quizIds[0]);
    const a = await startAttempt(s.learner.authz, s.quizIds[0]);
    await submitAttempt(s.learner.authz, a.id, { answers: answerAll(k, 0) });
    const actions = (
      await prisma.auditLog.findMany({
        where: { actorId: s.learner.user.id },
        orderBy: { id: "asc" },
      })
    ).map((x) => x.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "LESSON_COMPLETED",
        "SECTION_UNLOCKED",
        "QUIZ_ATTEMPT_STARTED",
        "QUIZ_ATTEMPT_SUBMITTED",
      ]),
    );
    const row = await prisma.quizAttempt.findUniqueOrThrow({
      where: { id: a.id },
    });
    expect(row).toMatchObject({
      cycle: 1,
      attemptNo: 1,
      passed: false,
      scorePercent: 0,
    });
    expect(row.answers).toHaveLength(k.length);
  });
});

describe("finishing the course", () => {
  it("completes the enrollment only when every section's quiz is passed", async () => {
    const s = await setup({ sections: 2 });
    await s.unlock();
    const pass = async (quizId: string) => {
      const a = await startAttempt(s.learner.authz, quizId);
      const k = await key(quizId);
      return submitAttempt(s.learner.authz, a.id, {
        answers: answerAll(k, k.length),
      });
    };
    const first = await pass(s.quizIds[0]);
    expect(first).toMatchObject({ passed: true, courseCompleted: false });
    expect(
      (
        await prisma.enrollment.findFirstOrThrow({
          where: { userId: s.learner.user.id },
        })
      ).status,
    ).toBe("ACTIVE");
    const last = await pass(s.quizIds[1]);
    expect(last.courseCompleted).toBe(true);
    const row = await prisma.enrollment.findFirstOrThrow({
      where: { userId: s.learner.user.id },
    });
    expect(row.status).toBe("COMPLETED");
    expect(row.completedAt).not.toBeNull();
    expect(
      await prisma.auditLog.count({
        where: { action: "ENROLLMENT_COMPLETED", entityId: row.id },
      }),
    ).toBe(1);
  });

  it("a section published without a quiz is done when its videos are", async () => {
    // A version published before quizzes existed.
    const s = await setup();
    await prisma.quiz.deleteMany({
      where: { section: { version: { courseId: s.course.id } } },
    });
    await s.unlock();
    expect(
      (
        await prisma.enrollment.findFirstOrThrow({
          where: { userId: s.learner.user.id },
        })
      ).status,
    ).toBe("COMPLETED");
    expect(
      (await getLearning(s.learner.authz, s.course.id)).sections[0].quiz,
    ).toBeNull();
  });
});
