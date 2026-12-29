// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { ConflictError } from "@/server/http/handler";
import { ForbiddenError } from "@/modules/authorization";
import { decryptSecret, encryptSecret } from "@/server/secrets";
import { enroll } from "@/modules/enrollment";
import { runReport } from "@/modules/reports";
import { startAttempt, submitAttempt } from "@/modules/assessments";
import { getLearning } from "@/modules/progress";
import { issueCertificate } from "@/modules/certificates";
import {
  acceptNotice,
  anonymizeUser,
  exportMyData,
  getNotice,
  runRetention,
  updateNotice,
} from "@/modules/privacy";
import { rotateSecretsKey } from "@/modules/privacy/rotate-key";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { cleanup, person, publishedCourse } from "../support/courses";
import { watchLessons } from "../support/watching";

let admin: Awaited<ReturnType<typeof person>>;
let teacher: Awaited<ReturnType<typeof person>>;

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  admin = await person("ADMIN");
  teacher = await person("INSTRUCTOR");
});
afterAll(async () => {
  await prisma.certificate.deleteMany({
    where: { user: { email: { contains: "anonim-" } } },
  });
  await prisma.certificate.deleteMany({
    where: { courseTitle: { startsWith: "KVKK" } },
  });
  await cleanup();
  await prisma.user.deleteMany({ where: { email: { startsWith: "anonim-" } } });
  await prisma.$disconnect();
});

describe("the privacy notice", () => {
  it("is unacknowledged at first, acknowledged once (idempotently, audited), and asked for again on a new version", async () => {
    const p = await person("PARTICIPANT");
    const n = await getNotice(p.user.id);
    expect(n.accepted).toBe(false);
    expect(n.text.length).toBeGreaterThan(50);
    await acceptNotice(p.user.id, n.version);
    await acceptNotice(p.user.id, n.version);
    expect((await getNotice(p.user.id)).accepted).toBe(true);
    expect(
      await prisma.privacyConsent.count({ where: { userId: p.user.id } }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { action: "PRIVACY_NOTICE_ACCEPTED", actorId: p.user.id },
      }),
    ).toBe(1);

    await expect(
      updateNotice(p.authz, { text: "x".repeat(30), newVersion: true }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const next = await updateNotice(admin.authz, {
      text: "Yeni aydınlatma metni, değişti.",
      newVersion: true,
    });
    expect(next.version).toBe(n.version + 1);
    expect((await getNotice(p.user.id)).accepted).toBe(false);
    await expect(acceptNotice(p.user.id, n.version)).rejects.toBeInstanceOf(
      ConflictError,
    ); // the old version
    await acceptNotice(p.user.id, next.version);
    expect((await getNotice(p.user.id)).accepted).toBe(true);

    // Editing the text without a new version keeps acknowledgements.
    await updateNotice(admin.authz, {
      text: "Yalnızca yazım düzeltmesi yapıldı.",
      newVersion: false,
    });
    expect((await getNotice(p.user.id)).accepted).toBe(true);
    // Put things back, so other runs start from the same notice.
    await prisma.systemSetting.update({
      where: { key: "privacy.noticeVersion" },
      data: { value: String(n.version) },
    });
    await prisma.systemSetting.update({
      where: { key: "privacy.noticeText" },
      data: { value: n.text },
    });
  });
});

describe("a person's own data", () => {
  it("contains their records and nobody else's", async () => {
    const course = await publishedCourse(teacher.authz, "KVKK dışa aktarım", {
      lessonDurationSec: 100,
    });
    const mine = await person("PARTICIPANT", { name: "Dışa Aktaran" });
    const other = await person("PARTICIPANT", { name: "Başka Kişi" });
    for (const p of [mine, other]) await enroll(p.authz, course.id);
    const view = await getLearning(mine.authz, course.id);
    await watchLessons(
      mine.authz,
      view.sections.flatMap((s) => s.lessons.map((l) => l.id)),
    );
    await watchLessons(
      other.authz,
      view.sections.flatMap((s) => s.lessons.map((l) => l.id)),
    );

    const data = await exportMyData(mine.user.id);
    expect(data.profile).toMatchObject({
      displayName: "Dışa Aktaran",
      email: mine.user.email,
    });
    expect(data.enrollments).toHaveLength(1);
    expect(data.watchSessions).toHaveLength(1);
    expect(JSON.stringify(data)).not.toContain("Başka Kişi");
    expect(JSON.stringify(data)).not.toContain(other.user.email);
    expect(JSON.stringify(data)).not.toMatch(/passwordHash|argon2/);
    expect(
      await prisma.auditLog.count({
        where: { action: "PERSONAL_DATA_EXPORTED", actorId: mine.user.id },
      }),
    ).toBe(1);
  });
});

describe("anonymization", () => {
  async function completedAndLeft() {
    const course = await publishedCourse(
      teacher.authz,
      `KVKK ${randomUUID().slice(0, 6)}`,
      { lessonDurationSec: 100 },
    );
    const p = await person("PARTICIPANT", { name: "Ayrılan Çalışan" });
    await enroll(p.authz, course.id);
    const view = await getLearning(p.authz, course.id);
    await watchLessons(
      p.authz,
      view.sections.flatMap((s) => s.lessons.map((l) => l.id)),
    );
    const quizId = view.sections[0].quiz?.quizId ?? "";
    const a = await startAttempt(p.authz, quizId);
    const qs = await prisma.question.findMany({
      where: { quizId },
      include: { choices: true },
    });
    await submitAttempt(p.authz, a.id, {
      answers: qs.map((q) => ({
        questionId: q.id,
        choiceIds: q.choices.filter((c) => c.isCorrect).map((c) => c.id),
      })),
    });
    const e = await prisma.enrollment.findFirstOrThrow({
      where: { userId: p.user.id },
    });
    const cert = await issueCertificate(e.id);
    await prisma.notification.create({
      data: {
        recipientId: p.user.id,
        type: "ASSIGNMENT_CREATED",
        title: "t",
        body: "b",
        entityType: "course",
        entityId: course.id,
      },
    });
    return { course, p, cert };
  }

  it("leaves active accounts alone", async () => {
    const p = await person("PARTICIPANT");
    expect(await anonymizeUser(p.user.id)).toBe(false);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: p.user.id } }))
        .displayName,
    ).toBe(p.user.displayName);
  });

  it("removes what identifies the person but keeps the records, so report totals do not move", async () => {
    const { course, p, cert } = await completedAndLeft();
    const before = await runReport(admin.authz, "progress", {
      courseId: course.id,
    });
    await prisma.user.update({
      where: { id: p.user.id },
      data: { status: "DISABLED" },
    });
    expect(await anonymizeUser(p.user.id)).toBe(true);
    expect(await anonymizeUser(p.user.id)).toBe(false);

    const row = await prisma.user.findUniqueOrThrow({
      where: { id: p.user.id },
    });
    expect(row).toMatchObject({
      displayName: "Anonim kullanıcı",
      firstName: "Anonim",
      username: null,
      externalId: null,
      passwordHash: null,
      status: "DISABLED",
    });
    expect(row.email).toBe(`anonim-${p.user.id}@anonymized.invalid`);
    expect(row.anonymizedAt).not.toBeNull();
    expect(
      await prisma.notification.count({ where: { recipientId: p.user.id } }),
    ).toBe(0);
    expect(await prisma.userRole.count({ where: { userId: p.user.id } })).toBe(
      0,
    );
    expect(
      (await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } }))
        .recipientName,
    ).toBe("Anonim kullanıcı");

    const after = await runReport(admin.authz, "progress", {
      courseId: course.id,
    });
    expect(after.summary).toEqual(before.summary);
    expect(after.rows).toHaveLength(before.rows.length);
    expect(after.rows[0]).toMatchObject({
      status: "COMPLETED",
      sectionsPassed: 1,
      quizAttempts: 1,
      user: "Anonim kullanıcı",
    });
    expect(
      (await runReport(admin.authz, "certificates", { courseId: course.id }))
        .rows,
    ).toHaveLength(1);
    expect(
      await prisma.auditLog.count({
        where: { action: "USER_ANONYMIZED", entityId: p.user.id },
      }),
    ).toBe(1);
  });
});

describe("the retention run", () => {
  it("anonymizes accounts switched off long enough, keeps the rest, and prunes old operational rows", async () => {
    const old = config.RETENTION_ANONYMIZE_AFTER_DAYS;
    config.RETENTION_ANONYMIZE_AFTER_DAYS = 10;
    try {
      const gone = await person("PARTICIPANT", { status: "DISABLED" });
      const recent = await person("PARTICIPANT", { status: "DISABLED" });
      const active = await person("PARTICIPANT");
      await prisma.$executeRaw`UPDATE "User" SET "updatedAt" = now() - interval '20 days' WHERE id = ${gone.user.id}::uuid`;
      await prisma.$executeRaw`UPDATE "User" SET "updatedAt" = now() - interval '20 days' WHERE id = ${active.user.id}::uuid`;

      const kept = await prisma.notification.create({
        data: {
          recipientId: active.user.id,
          type: "ASSIGNMENT_CREATED",
          title: "unread",
          body: "b",
          entityType: "course",
          entityId: "x",
        },
      });
      const stale = await prisma.notification.create({
        data: {
          recipientId: active.user.id,
          type: "ASSIGNMENT_CREATED",
          title: "old",
          body: "b",
          entityType: "course",
          entityId: "x",
          readAt: new Date(Date.now() - 400 * 86_400_000),
        },
      });
      const fresh = await prisma.notification.create({
        data: {
          recipientId: active.user.id,
          type: "ASSIGNMENT_CREATED",
          title: "new",
          body: "b",
          entityType: "course",
          entityId: "x",
          readAt: new Date(),
        },
      });
      await prisma.emailLog.create({
        data: {
          templateKey: "t",
          toAddress: "old@editortest.local",
          subject: "s",
          status: "SENT",
          queuedAt: new Date(Date.now() - 500 * 86_400_000),
        },
      });
      const job = await prisma.backgroundJob.create({
        data: {
          type: "EMAIL_SEND",
          payload: {},
          status: "SUCCEEDED",
          completedAt: new Date(Date.now() - 90 * 86_400_000),
        },
      });

      const r = await runRetention();
      expect(r.anonymized).toBeGreaterThanOrEqual(1);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: gone.user.id } }))
          .anonymizedAt,
      ).not.toBeNull();
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: recent.user.id } }))
          .anonymizedAt,
      ).toBeNull();
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: active.user.id } }))
          .anonymizedAt,
      ).toBeNull();
      expect(
        await prisma.notification.findUnique({ where: { id: stale.id } }),
      ).toBeNull();
      expect(
        await prisma.notification.findUnique({ where: { id: kept.id } }),
      ).not.toBeNull();
      expect(
        await prisma.notification.findUnique({ where: { id: fresh.id } }),
      ).not.toBeNull();
      expect(
        await prisma.emailLog.count({
          where: { toAddress: "old@editortest.local" },
        }),
      ).toBe(0);
      expect(
        await prisma.backgroundJob.findUnique({ where: { id: job.id } }),
      ).toBeNull();
    } finally {
      config.RETENTION_ANONYMIZE_AFTER_DAYS = old;
    }
  });

  it("is switched off by zero", async () => {
    const old = config.RETENTION_ANONYMIZE_AFTER_DAYS;
    config.RETENTION_ANONYMIZE_AFTER_DAYS = 0;
    try {
      const p = await person("PARTICIPANT", { status: "DISABLED" });
      await prisma.$executeRaw`UPDATE "User" SET "updatedAt" = now() - interval '9999 days' WHERE id = ${p.user.id}::uuid`;
      await runRetention();
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: p.user.id } }))
          .anonymizedAt,
      ).toBeNull();
    } finally {
      config.RETENTION_ANONYMIZE_AFTER_DAYS = old;
    }
  });
});

describe("secrets key rotation", () => {
  const OLD = "old-key-old-key-old-key-old-key-old-key";
  const NEW = "new-key-new-key-new-key-new-key-new-key";

  it("moves the database secrets to a new key, and the old key stops working", async () => {
    const smtp = await prisma.smtpSettings.upsert({
      where: { id: 1 },
      create: { id: 1, passwordEnc: encryptSecret("smtp-pass", OLD) },
      update: { passwordEnc: encryptSecret("smtp-pass", OLD) },
    });
    const dir = await prisma.directoryConnection.upsert({
      where: { id: 1 },
      create: { id: 1, bindPasswordEnc: encryptSecret("dir-pass", OLD) },
      update: { bindPasswordEnc: encryptSecret("dir-pass", OLD) },
    });
    expect(smtp.id + dir.id).toBe(2);
    expect(await rotateSecretsKey(OLD, NEW)).toEqual({ rotated: 2 });
    const s = await prisma.smtpSettings.findUniqueOrThrow({ where: { id: 1 } });
    const d = await prisma.directoryConnection.findUniqueOrThrow({
      where: { id: 1 },
    });
    expect(decryptSecret(s.passwordEnc ?? "", NEW)).toBe("smtp-pass");
    expect(decryptSecret(d.bindPasswordEnc ?? "", NEW)).toBe("dir-pass");
    expect(() => decryptSecret(s.passwordEnc ?? "", OLD)).toThrow();
    expect(
      await prisma.auditLog.count({ where: { action: "SECRETS_KEY_ROTATED" } }),
    ).toBeGreaterThan(0);
  });

  it("changes nothing when the old key is wrong, and refuses bad new keys", async () => {
    const before = await prisma.smtpSettings.findUniqueOrThrow({
      where: { id: 1 },
    });
    await expect(
      rotateSecretsKey(
        "wrong-wrong-wrong-wrong-wrong-wrong-wr",
        "third-key-third-key-third-key-third-key",
      ),
    ).rejects.toThrow();
    expect(
      (await prisma.smtpSettings.findUniqueOrThrow({ where: { id: 1 } }))
        .passwordEnc,
    ).toBe(before.passwordEnc);
    await expect(rotateSecretsKey(NEW, NEW)).rejects.toThrow(/same/);
    await expect(rotateSecretsKey(NEW, "short")).rejects.toThrow(/32/);
    await prisma.smtpSettings.update({
      where: { id: 1 },
      data: { passwordEnc: null },
    });
    await prisma.directoryConnection.update({
      where: { id: 1 },
      data: { bindPasswordEnc: null },
    });
  });
});
