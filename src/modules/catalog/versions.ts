/**
 * Course versions: the publish workflow, opening a new draft from the live
 * version, and comparing two versions. A published version never changes;
 * learners resolve `Course.publishedVersionId`, the builder edits
 * `Course.currentVersionId`.
 */
import { prisma } from "@/server/db";
import {
  CommentRequiredError,
  ConflictError,
  NotFoundError,
  NotReadyError,
  WorkflowError,
} from "@/server/http/handler";
import { config } from "@/server/config";
import { writeAudit } from "@/modules/audit";
import {
  assert,
  can,
  ForbiddenError,
  usersWithPermission,
  type AuthorizedUser,
} from "@/modules/authorization";
import { writeNotification } from "@/modules/notifications";
import { authorizeCourse, currentVersion, type Tx } from "./service";
import {
  actionsFrom,
  nextStatus,
  type VersionStatus,
  type WorkflowAction,
} from "./workflow";

export interface VersionSummaryDto {
  id: string;
  number: number;
  status: VersionStatus;
  title: string;
  createdAt: string;
  publishedAt: string | null;
  isCurrent: boolean;
  isPublished: boolean;
}

export interface WorkflowDto {
  reviewRequired: boolean;
  versionId: string;
  status: VersionStatus;
  /** What this user may do right now. */
  actions: WorkflowAction[];
  /** Why this version cannot be submitted or published yet. */
  issues: string[];
  reviewNote: string | null;
  submittedByName: string | null;
  /** The live version's number, if any. */
  publishedNumber: number | null;
  /** A new draft can be opened (the current version is the published one). */
  canOpenDraft: boolean;
  versions: VersionSummaryDto[];
}

const REVIEWER_ACTIONS: readonly WorkflowAction[] = [
  "APPROVE",
  "REQUEST_CHANGES",
];

type LoadedVersion = Awaited<ReturnType<typeof currentVersion>>;

/** What stops this version from going to review or live. Empty = ready. */
export function publishIssues(version: LoadedVersion): string[] {
  const issues: string[] = [];
  if (!version.title.trim()) issues.push("Kurs adı boş.");
  const lessons = version.sections.flatMap((s) => s.lessons);
  if (version.sections.length === 0) issues.push("En az bir bölüm ekleyin.");
  for (const section of version.sections) {
    if (section.lessons.length === 0) {
      issues.push(`"${section.title}" bölümünde ders yok.`);
    }
    if (!section.quiz) issues.push(`"${section.title}" bölümünde sınav yok.`);
  }
  for (const lesson of lessons) {
    if (!lesson.video) issues.push(`"${lesson.title}" dersinde video yok.`);
    else if (lesson.video.status !== "READY") {
      issues.push(`"${lesson.title}" dersinin videosu henüz hazır değil.`);
    }
  }
  return issues;
}

function allowedFor(
  authz: AuthorizedUser,
  course: { ownerId: string; instructorIds: string[] },
  version: { status: VersionStatus; submittedById: string | null },
  courseActive: boolean,
): WorkflowAction[] {
  if (!courseActive) return [];
  return actionsFrom(version.status, config.COURSE_REVIEW_REQUIRED).filter(
    (action) => {
      if (REVIEWER_ACTIONS.includes(action)) {
        return (
          authz.permissions.has("COURSE_REVIEW") &&
          version.submittedById !== authz.id
        );
      }
      return can(authz, "COURSE_EDIT", { kind: "course", ...course });
    },
  );
}

export async function getWorkflow(
  authz: AuthorizedUser,
  courseId: string,
): Promise<WorkflowDto> {
  await authorizeCourse(authz, "COURSE_VIEW", courseId);
  const course = await prisma.course.findUniqueOrThrow({
    where: { id: courseId },
    include: { instructors: { select: { userId: true } } },
  });
  const version = await currentVersion(prisma, courseId);
  const versions = await prisma.courseVersion.findMany({
    where: { courseId },
    orderBy: { number: "desc" },
  });
  const submitter = version.submittedById
    ? await prisma.user.findUnique({
        where: { id: version.submittedById },
        select: { displayName: true },
      })
    : null;
  const published = versions.find((v) => v.id === course.publishedVersionId);
  const reviewRequired = config.COURSE_REVIEW_REQUIRED;
  const actions = allowedFor(
    authz,
    {
      ownerId: course.ownerId,
      instructorIds: course.instructors.map((i) => i.userId),
    },
    version,
    course.status === "ACTIVE",
  );
  return {
    reviewRequired,
    versionId: version.id,
    status: version.status,
    actions,
    issues:
      actions.includes("SUBMIT") || actions.includes("PUBLISH")
        ? publishIssues(version)
        : [],
    reviewNote: version.reviewNote,
    submittedByName: submitter?.displayName ?? null,
    publishedNumber: published?.number ?? null,
    canOpenDraft:
      course.status === "ACTIVE" &&
      version.status === "PUBLISHED" &&
      can(authz, "COURSE_EDIT", {
        kind: "course",
        ownerId: course.ownerId,
        instructorIds: course.instructors.map((i) => i.userId),
      }),
    versions: versions.map((v) => ({
      id: v.id,
      number: v.number,
      status: v.status,
      title: v.title,
      createdAt: v.createdAt.toISOString(),
      publishedAt: v.publishedAt?.toISOString() ?? null,
      isCurrent: v.id === course.currentVersionId,
      isPublished: v.id === course.publishedVersionId,
    })),
  };
}

export interface TransitionInput {
  action: WorkflowAction;
  /** The version the user was looking at; a stale screen is refused. */
  versionId: string;
  comment?: string;
}

const AUDIT_ACTION: Record<WorkflowAction, string> = {
  SUBMIT: "COURSE_VERSION_SUBMITTED",
  WITHDRAW: "COURSE_VERSION_WITHDRAWN",
  APPROVE: "COURSE_VERSION_APPROVED",
  REQUEST_CHANGES: "COURSE_VERSION_CHANGES_REQUESTED",
  PUBLISH: "COURSE_VERSION_PUBLISHED",
};

async function lockCourse(tx: Tx, courseId: string) {
  await tx.$queryRaw`SELECT id FROM "Course" WHERE id = ${courseId}::uuid FOR UPDATE`;
}

/** The only code path that changes a version's status. */
export async function transitionVersion(
  authz: AuthorizedUser,
  courseId: string,
  input: TransitionInput,
): Promise<WorkflowDto> {
  if (REVIEWER_ACTIONS.includes(input.action)) {
    assert(authz, "COURSE_REVIEW");
    await authorizeCourse(authz, "COURSE_VIEW", courseId);
  } else {
    await authorizeCourse(authz, "COURSE_EDIT", courseId);
  }
  const comment = input.comment?.trim() ?? "";
  if (input.action === "REQUEST_CHANGES" && !comment) {
    throw new CommentRequiredError(
      "Düzeltme isterken ne değişmeli, yazın.",
      "comment",
    );
  }

  await prisma.$transaction(async (tx) => {
    await lockCourse(tx, courseId);
    const course = await tx.course.findUniqueOrThrow({
      where: { id: courseId },
      select: { status: true, publishedVersionId: true },
    });
    if (course.status !== "ACTIVE") {
      throw new ConflictError("Arşivlenmiş kursun sürümü değiştirilemez.");
    }
    const version = await currentVersion(tx, courseId);
    if (version.id !== input.versionId) {
      throw new WorkflowError(
        "Sürüm bu arada değişti. Sayfayı yenileyin.",
        "STALE_RESOURCE",
      );
    }
    const to = nextStatus(
      version.status,
      input.action,
      config.COURSE_REVIEW_REQUIRED,
    );
    if (
      REVIEWER_ACTIONS.includes(input.action) &&
      version.submittedById === authz.id
    ) {
      throw new ForbiddenError("COURSE_REVIEW");
    }
    if (input.action === "SUBMIT" || input.action === "PUBLISH") {
      const issues = publishIssues(version);
      if (issues.length > 0) {
        throw new NotReadyError(
          "Sürüm henüz hazır değil.",
          issues.map((message) => ({ field: "version", message })),
        );
      }
    }

    const now = new Date();
    const data: Parameters<typeof tx.courseVersion.update>[0]["data"] = {
      status: to,
    };
    if (input.action === "SUBMIT") {
      Object.assign(data, {
        submittedById: authz.id,
        submittedAt: now,
        reviewedById: null,
        reviewedAt: null,
        reviewNote: null,
      });
    } else if (input.action === "WITHDRAW") {
      Object.assign(data, { submittedById: null, submittedAt: null });
    } else if (
      input.action === "APPROVE" ||
      input.action === "REQUEST_CHANGES"
    ) {
      Object.assign(data, {
        reviewedById: authz.id,
        reviewedAt: now,
        reviewNote: comment || null,
      });
    } else if (input.action === "PUBLISH") {
      Object.assign(data, { publishedAt: now });
      if (
        course.publishedVersionId &&
        course.publishedVersionId !== version.id
      ) {
        await tx.courseVersion.update({
          where: { id: course.publishedVersionId },
          data: { status: "ARCHIVED" },
        });
        await writeAudit(
          {
            actorId: authz.id,
            action: "COURSE_VERSION_ARCHIVED",
            entityType: "CourseVersion",
            entityId: course.publishedVersionId,
            metadata: { supersededBy: version.id },
          },
          tx,
        );
      }
      await tx.course.update({
        where: { id: courseId },
        data: { publishedVersionId: version.id },
      });
    }
    await tx.courseVersion.update({ where: { id: version.id }, data });
    await tx.course.update({
      where: { id: courseId },
      data: { updatedAt: now },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: AUDIT_ACTION[input.action],
        entityType: "CourseVersion",
        entityId: version.id,
        metadata: {
          courseId,
          number: version.number,
          from: version.status,
          to,
          ...(comment ? { comment } : {}),
        },
      },
      tx,
    );
    await notify(tx, authz, input.action, courseId, version, comment);
  });
  return getWorkflow(authz, courseId);
}

async function notify(
  tx: Tx,
  authz: AuthorizedUser,
  action: WorkflowAction,
  courseId: string,
  version: LoadedVersion,
  comment: string,
) {
  const common = {
    entityType: "course_review",
    entityId: courseId,
    actorId: authz.id,
  };
  if (action === "SUBMIT") {
    const reviewers = (await usersWithPermission("COURSE_REVIEW")).filter(
      (id) => id !== authz.id,
    );
    for (const recipientId of reviewers) {
      await writeNotification(
        {
          ...common,
          recipientId,
          type: "COURSE_REVIEW_REQUESTED",
          title: "İnceleme bekliyor",
          body: `"${version.title}" yayın için incelemenize gönderildi.`,
        },
        tx,
      );
    }
  } else if (action === "APPROVE" || action === "REQUEST_CHANGES") {
    if (!version.submittedById) return;
    await writeNotification(
      {
        ...common,
        recipientId: version.submittedById,
        type:
          action === "APPROVE" ? "COURSE_APPROVED" : "COURSE_CHANGES_REQUESTED",
        title: action === "APPROVE" ? "Kursunuz onaylandı" : "Düzeltme istendi",
        body:
          action === "APPROVE"
            ? `"${version.title}" onaylandı; yayımlayabilirsiniz.`
            : `"${version.title}": ${comment}`,
      },
      tx,
    );
  }
}

/** Copies a section's quiz, with the same question keys, into the section of a new draft. */
async function cloneQuiz(tx: Tx, fromSectionId: string, toSectionId: string) {
  const quiz = await tx.quiz.findUnique({
    where: { sectionId: fromSectionId },
    include: {
      questions: {
        orderBy: { position: "asc" },
        include: { choices: { orderBy: { position: "asc" } } },
      },
    },
  });
  if (!quiz) return;
  const copy = await tx.quiz.create({
    data: {
      sectionId: toSectionId,
      passRate: quiz.passRate,
      maxAttempts: quiz.maxAttempts,
      shuffleQuestions: quiz.shuffleQuestions,
      shuffleChoices: quiz.shuffleChoices,
    },
  });
  for (const q of quiz.questions) {
    const question = await tx.question.create({
      data: {
        quizId: copy.id,
        questionKey: q.questionKey,
        position: q.position,
        kind: q.kind,
        text: q.text,
      },
    });
    await tx.choice.createMany({
      data: q.choices.map((c) => ({
        questionId: question.id,
        position: c.position,
        text: c.text,
        isCorrect: c.isCorrect,
      })),
    });
  }
}

/**
 * Opens a new draft from the live version: same details, outline, videos and
 * visibility rules. Lessons keep their `lessonKey` so progress can follow an
 * unchanged lesson into the new version.
 */
export async function openDraftVersion(
  authz: AuthorizedUser,
  courseId: string,
): Promise<WorkflowDto> {
  await authorizeCourse(authz, "COURSE_EDIT", courseId);
  await prisma.$transaction(async (tx) => {
    await lockCourse(tx, courseId);
    const course = await tx.course.findUniqueOrThrow({
      where: { id: courseId },
      select: { status: true },
    });
    if (course.status !== "ACTIVE") {
      throw new ConflictError("Arşivlenmiş kursta yeni sürüm açılamaz.");
    }
    const source = await currentVersion(tx, courseId);
    if (source.status !== "PUBLISHED") {
      throw new ConflictError(
        "Yeni sürüm yalnızca yayındaki sürümden açılır; bu kursun açık bir taslağı zaten var.",
      );
    }
    const latest = await tx.courseVersion.aggregate({
      where: { courseId },
      _max: { number: true },
    });
    const draft = await tx.courseVersion.create({
      data: {
        courseId,
        number: (latest._max.number ?? source.number) + 1,
        status: "DRAFT",
        title: source.title,
        description: source.description,
        outcomes: source.outcomes ?? [],
        level: source.level,
        passRate: source.passRate,
        restricted: source.restricted,
        coverKey: source.coverKey,
      },
    });
    if (source.rules.length > 0) {
      await tx.courseVisibilityRule.createMany({
        data: source.rules.map((r) => ({
          versionId: draft.id,
          kind: r.kind,
          targetId: r.targetId,
        })),
      });
    }
    for (const section of source.sections) {
      const copy = await tx.section.create({
        data: {
          versionId: draft.id,
          position: section.position,
          title: section.title,
        },
      });
      await cloneQuiz(tx, section.id, copy.id);
      if (section.lessons.length > 0) {
        await tx.lesson.createMany({
          data: section.lessons.map((l) => ({
            sectionId: copy.id,
            lessonKey: l.lessonKey,
            position: l.position,
            kind: l.kind,
            title: l.title,
            description: l.description,
            videoId: l.video?.id ?? null,
          })),
        });
      }
    }
    await tx.course.update({
      where: { id: courseId },
      data: { currentVersionId: draft.id, updatedAt: new Date() },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "COURSE_VERSION_CREATED",
        entityType: "CourseVersion",
        entityId: draft.id,
        metadata: { courseId, number: draft.number, basedOn: source.number },
      },
      tx,
    );
  });
  return getWorkflow(authz, courseId);
}

// ---------------------------------------------------------------- compare

export interface VersionDiffDto {
  from: { id: string; number: number };
  to: { id: string; number: number };
  details: { field: string; from: string; to: string }[];
  sections: { added: string[]; removed: string[] };
  lessons: {
    added: { title: string; section: string }[];
    removed: { title: string; section: string }[];
    changed: { title: string; changes: string[] }[];
  };
  questions: {
    added: { text: string; section: string }[];
    removed: { text: string; section: string }[];
    changed: { text: string; changes: string[] }[];
  };
  /** Pass mark, attempts or shuffling changed on a section's quiz. */
  quizSettings: { section: string; changes: string[] }[];
}

async function loadForDiff(courseId: string, versionId: string) {
  const v = await prisma.courseVersion.findFirst({
    where: { id: versionId, courseId },
    include: {
      sections: {
        orderBy: { position: "asc" },
        include: {
          lessons: { orderBy: { position: "asc" } },
          quiz: {
            include: {
              questions: {
                orderBy: { position: "asc" },
                include: { choices: { orderBy: { position: "asc" } } },
              },
            },
          },
        },
      },
    },
  });
  if (!v) throw new NotFoundError();
  return v;
}

/** What changed between two versions of a course. Defaults: the live version against the one being edited. */
export async function compareVersions(
  authz: AuthorizedUser,
  courseId: string,
  fromId?: string,
  toId?: string,
): Promise<VersionDiffDto> {
  await authorizeCourse(authz, "COURSE_VIEW", courseId);
  const course = await prisma.course.findUniqueOrThrow({
    where: { id: courseId },
    select: { currentVersionId: true, publishedVersionId: true },
  });
  const from = fromId ?? course.publishedVersionId;
  const to = toId ?? course.currentVersionId;
  if (!from || !to) throw new NotFoundError();
  const [a, b] = await Promise.all([
    loadForDiff(courseId, from),
    loadForDiff(courseId, to),
  ]);

  const text = (v: unknown) =>
    Array.isArray(v) ? v.join(" | ") : String(v ?? "");
  const details = (
    [
      ["Kurs adı", a.title, b.title],
      ["Açıklama", a.description, b.description],
      ["Kazanımlar", text(a.outcomes), text(b.outcomes)],
      ["Seviye", a.level, b.level],
      ["Geçme yüzdesi", `%${a.passRate}`, `%${b.passRate}`],
      [
        "Kısıtlı görünürlük",
        a.restricted ? "evet" : "hayır",
        b.restricted ? "evet" : "hayır",
      ],
    ] as const
  )
    .filter(([, x, y]) => x !== y)
    .map(([field, x, y]) => ({ field, from: x, to: y }));

  const sectionTitles = (v: typeof a) => v.sections.map((s) => s.title);
  const bTitles = sectionTitles(b);
  const aTitles = sectionTitles(a);
  const flat = (v: typeof a) =>
    new Map(
      v.sections.flatMap((s) =>
        s.lessons.map(
          (l) => [l.lessonKey, { ...l, section: s.title }] as const,
        ),
      ),
    );
  const la = flat(a);
  const lb = flat(b);

  const changed: VersionDiffDto["lessons"]["changed"] = [];
  for (const [key, after] of lb) {
    const before = la.get(key);
    if (!before) continue;
    const changes: string[] = [];
    if (before.title !== after.title)
      changes.push(`Başlık: "${before.title}" → "${after.title}"`);
    if (before.description !== after.description)
      changes.push("Açıklama değişti");
    if (before.videoId !== after.videoId) changes.push("Video değişti");
    if (before.section !== after.section) {
      changes.push(`Bölüm: "${before.section}" → "${after.section}"`);
    }
    if (changes.length > 0) changed.push({ title: after.title, changes });
  }
  const flatQuestions = (v: typeof a) =>
    new Map(
      v.sections.flatMap((s) =>
        (s.quiz?.questions ?? []).map(
          (q) => [q.questionKey, { ...q, section: s.title }] as const,
        ),
      ),
    );
  const qa = flatQuestions(a);
  const qb = flatQuestions(b);
  const choicesOf = (q: { choices: { text: string; isCorrect: boolean }[] }) =>
    q.choices
      .map((c) => `${c.isCorrect ? "+" : "-"}${c.text}`)
      .sort()
      .join("\n");
  const changedQuestions: VersionDiffDto["questions"]["changed"] = [];
  for (const [key, after] of qb) {
    const before = qa.get(key);
    if (!before) continue;
    const changes: string[] = [];
    if (before.text !== after.text)
      changes.push(`Soru: "${before.text}" → "${after.text}"`);
    if (before.kind !== after.kind) changes.push("Soru türü değişti");
    if (choicesOf(before) !== choicesOf(after))
      changes.push("Şıklar veya doğru cevap değişti");
    if (changes.length > 0)
      changedQuestions.push({ text: after.text, changes });
  }
  const settings = (v: typeof a) =>
    new Map(
      v.sections.flatMap((s) => (s.quiz ? [[s.title, s.quiz] as const] : [])),
    );
  const sa = settings(a);
  const quizSettings: VersionDiffDto["quizSettings"] = [];
  for (const [section, after] of settings(b)) {
    const before = sa.get(section);
    if (!before) continue;
    const changes: string[] = [];
    if (before.passRate !== after.passRate)
      changes.push(
        `Geçme yüzdesi: ${before.passRate ?? "kurs varsayılanı"} → ${after.passRate ?? "kurs varsayılanı"}`,
      );
    if (before.maxAttempts !== after.maxAttempts)
      changes.push(
        `Deneme hakkı: ${before.maxAttempts ?? "sistem varsayılanı"} → ${after.maxAttempts ?? "sistem varsayılanı"}`,
      );
    if (before.shuffleQuestions !== after.shuffleQuestions)
      changes.push("Soru karıştırma değişti");
    if (before.shuffleChoices !== after.shuffleChoices)
      changes.push("Şık karıştırma değişti");
    if (changes.length > 0) quizSettings.push({ section, changes });
  }

  return {
    from: { id: a.id, number: a.number },
    to: { id: b.id, number: b.number },
    details,
    questions: {
      added: [...qb]
        .filter(([k]) => !qa.has(k))
        .map(([, q]) => ({ text: q.text, section: q.section })),
      removed: [...qa]
        .filter(([k]) => !qb.has(k))
        .map(([, q]) => ({ text: q.text, section: q.section })),
      changed: changedQuestions,
    },
    quizSettings,
    sections: {
      added: bTitles.filter((t) => !aTitles.includes(t)),
      removed: aTitles.filter((t) => !bTitles.includes(t)),
    },
    lessons: {
      added: [...lb]
        .filter(([k]) => !la.has(k))
        .map(([, l]) => ({ title: l.title, section: l.section })),
      removed: [...la]
        .filter(([k]) => !lb.has(k))
        .map(([, l]) => ({ title: l.title, section: l.section })),
      changed,
    },
  };
}
