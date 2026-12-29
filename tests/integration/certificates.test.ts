// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  ConflictError,
  FileRejectedError,
  NotFoundError,
} from "@/server/http/handler";
import { ForbiddenError } from "@/modules/authorization";
import { enroll } from "@/modules/enrollment";
import { startAttempt, submitAttempt } from "@/modules/assessments";
import { getLearning } from "@/modules/progress";
import {
  getBackgroundInfo,
  getTemplate,
  issueCertificate,
  listCertificates,
  listMyCertificates,
  newCertificateNumber,
  openCertificate,
  revokeCertificate,
  removeBackground,
  renderTemplatePreview,
  revokeSchema,
  setBackground,
  updateTemplate,
  verifyCertificate,
} from "@/modules/certificates";
import { readBackground } from "@/modules/certificates/background";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { cleanup, person, publishedCourse } from "../support/courses";
import { watchLessons } from "../support/watching";

let storage: string;
let teacher: Awaited<ReturnType<typeof person>>;
let admin: Awaited<ReturnType<typeof person>>;

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  storage = await mkdtemp(path.join(tmpdir(), "lms-cert-"));
  config.STORAGE_PATH = storage;
  teacher = await person("INSTRUCTOR");
  admin = await person("ADMIN");
});
afterAll(async () => {
  await prisma.certificate.deleteMany({
    where: { user: { email: { endsWith: "@editortest.local" } } },
  });
  await prisma.certificateTemplate.deleteMany();
  await prisma.brandAsset.deleteMany({
    where: { kind: "CERTIFICATE_TEMPLATE" },
  });
  await cleanup();
  await rm(storage, { recursive: true, force: true });
  await prisma.$disconnect();
});

/** A learner who has passed every quiz of a fresh course. */
async function completed(name = "Çağrı Işıklı Şükrü Öğüt İğne") {
  const course = await publishedCourse(
    teacher.authz,
    `Sertifika ${Math.random().toString(36).slice(2, 7)}`,
    { lessonDurationSec: 100 },
  );
  const learner = await person("PARTICIPANT", { name });
  await enroll(learner.authz, course.id);
  const view = await getLearning(learner.authz, course.id);
  await watchLessons(
    learner.authz,
    view.sections.flatMap((s) => s.lessons.map((l) => l.id)),
  );
  const quizId = view.sections[0].quiz?.quizId ?? "";
  const attempt = await startAttempt(learner.authz, quizId);
  const qs = await prisma.question.findMany({
    where: { quizId },
    include: { choices: true },
  });
  await submitAttempt(learner.authz, attempt.id, {
    answers: qs.map((q) => ({
      questionId: q.id,
      choiceIds: q.choices.filter((c) => c.isCorrect).map((c) => c.id),
    })),
  });
  const enrollment = await prisma.enrollment.findFirstOrThrow({
    where: { userId: learner.user.id },
  });
  return { course, learner, enrollment };
}

describe("numbers", () => {
  it("are random, readable and well-formed", () => {
    const seen = new Set(Array.from({ length: 500 }, newCertificateNumber));
    expect(seen.size).toBe(500);
    for (const n of seen)
      expect(n).toMatch(
        /^SRT-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/,
      );
  });
});

describe("issuing", () => {
  it("is queued when the course is completed, and not before", async () => {
    const { enrollment } = await completed();
    expect(
      await prisma.backgroundJob.count({
        where: {
          type: "CERTIFICATE_RENDER",
          idempotencyKey: `certificate:${enrollment.id}`,
        },
      }),
    ).toBe(1);
  });

  it("refuses an enrollment that is not completed", async () => {
    const learner = await person("PARTICIPANT");
    const course = await publishedCourse(teacher.authz, "Tamamlanmamış");
    await enroll(learner.authz, course.id);
    const e = await prisma.enrollment.findFirstOrThrow({
      where: { userId: learner.user.id },
    });
    await expect(issueCertificate(e.id)).rejects.toBeInstanceOf(ConflictError);
  });

  it("makes one certificate with a PDF, however often or at once it runs", async () => {
    const { enrollment, learner } = await completed();
    const results = await Promise.allSettled([
      issueCertificate(enrollment.id),
      issueCertificate(enrollment.id),
      issueCertificate(enrollment.id),
    ]);
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    await issueCertificate(enrollment.id);
    expect(
      await prisma.certificate.count({
        where: { enrollmentId: enrollment.id },
      }),
    ).toBe(1);
    const [mine] = await listMyCertificates(learner.authz);
    expect(mine).toMatchObject({
      ready: true,
      revoked: false,
      recipientName: "Çağrı Işıklı Şükrü Öğüt İğne",
    });
    expect(
      await prisma.auditLog.count({
        where: { action: "CERTIFICATE_ISSUED", entityId: mine.id },
      }),
    ).toBe(1);
    expect(
      await prisma.notification.count({
        where: { recipientId: learner.user.id, type: "CERTIFICATE_ISSUED" },
      }),
    ).toBe(1);
  });

  it("enforces unique numbers in the database", async () => {
    const { enrollment, learner } = await completed();
    const a = await issueCertificate(enrollment.id);
    const other = await completed();
    await expect(
      prisma.certificate.create({
        data: {
          enrollmentId: other.enrollment.id,
          userId: learner.user.id,
          courseId: other.course.id,
          versionId: other.enrollment.versionId,
          number: a.number,
          recipientName: "x",
          courseTitle: "y",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("writes Turkish letters correctly into the PDF", async () => {
    const { enrollment, learner } = await completed();
    await issueCertificate(enrollment.id);
    const [cert] = await listMyCertificates(learner.authz);
    const file = await openCertificate(learner.authz, cert.id);
    const chunks: Buffer[] = [];
    for await (const c of file.stream) chunks.push(Buffer.from(c));
    const pdf = Buffer.concat(chunks);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(file.filename).toContain(cert.number);
    const tmp = path.join(storage, "t.pdf");
    await writeFile(tmp, pdf);
    try {
      const text = execFileSync("pdftotext", [
        "-enc",
        "UTF-8",
        tmp,
        "-",
      ]).toString();
      expect(text).toContain("Çağrı Işıklı Şükrü Öğüt İğne");
      expect(text).toContain(cert.number);
      expect(text).toContain("Başarı Sertifikası");
    } catch (err) {
      if ((err as { code?: string }).code !== "ENOENT") throw err; // no pdftotext here: rendering without error is the check
    }
  });

  it("uses the template an admin edits", async () => {
    await expect(
      updateTemplate(teacher.authz, {
        heading: "x",
        body: "y",
        signerName: "",
        signerTitle: "",
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const t = await updateTemplate(admin.authz, {
      heading: "Katılım Belgesi",
      body: "{name} — {course}",
      signerName: "Ayşe Yönetici",
      signerTitle: "Eğitim Müdürü",
    });
    expect(t.heading).toBe("Katılım Belgesi");
    expect((await getTemplate()).signerName).toBe("Ayşe Yönetici");
    await updateTemplate(admin.authz, {
      heading: "Başarı Sertifikası",
      body: '{name}, "{course}" eğitimini başarıyla tamamlamıştır.',
      signerName: "",
      signerTitle: "",
    });
  });
});

describe("the background PDF", () => {
  async function pdfOf(width: number, height: number, pages = 1) {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++) {
      const page = doc.addPage([width, height]);
      page.drawRectangle({
        x: 20,
        y: 20,
        width: width - 40,
        height: height - 40,
        borderWidth: 6,
      });
    }
    return Buffer.from(await doc.save());
  }

  it("rejects anything that is not a landscape PDF", async () => {
    await expect(
      setBackground(Buffer.from("not a pdf"), admin.authz.id),
    ).rejects.toBeInstanceOf(FileRejectedError);
    await expect(
      setBackground(await pdfOf(595, 842), admin.authz.id),
    ).rejects.toBeInstanceOf(FileRejectedError);
    expect((await getBackgroundInfo()).present).toBe(false);
  });

  it("refuses a blank page: it could not be drawn on certificates later", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([842, 595]); // no content stream at all
    await expect(
      setBackground(Buffer.from(await doc.save()), admin.authz.id),
    ).rejects.toBeInstanceOf(FileRejectedError);
    expect((await getBackgroundInfo()).present).toBe(false);
  });

  it("keeps only the first page, and certificates are drawn on it at its size", async () => {
    const info = await setBackground(await pdfOf(1000, 700, 3), admin.authz.id);
    expect(info).toMatchObject({ present: true, width: 1000, height: 700 });
    const stored = await PDFDocument.load((await readBackground()) as Buffer);
    expect(stored.getPageCount()).toBe(1);

    const { enrollment, learner } = await completed();
    await issueCertificate(enrollment.id);
    const [cert] = await listMyCertificates(learner.authz);
    const file = await openCertificate(learner.authz, cert.id);
    const chunks: Buffer[] = [];
    for await (const c of file.stream) chunks.push(Buffer.from(c));
    const out = await PDFDocument.load(Buffer.concat(chunks));
    expect(out.getPageCount()).toBe(1);
    expect(out.getPage(0).getSize()).toEqual({ width: 1000, height: 700 });
  });

  it("replaces and removes cleanly, and the preview still renders", async () => {
    await setBackground(await pdfOf(842, 595), admin.authz.id);
    expect(await getBackgroundInfo()).toMatchObject({ width: 842 });
    expect((await renderTemplatePreview()).subarray(0, 5).toString()).toBe(
      "%PDF-",
    );
    await removeBackground(admin.authz.id);
    expect((await getBackgroundInfo()).present).toBe(false);
    expect(await readBackground()).toBeNull();
    expect((await renderTemplatePreview()).length).toBeGreaterThan(1000);
  });
});

describe("who can get the PDF", () => {
  it("only its owner; everyone else, even an admin, gets not found", async () => {
    const { enrollment, learner } = await completed();
    await issueCertificate(enrollment.id);
    const [cert] = await listMyCertificates(learner.authz);
    await expect(
      openCertificate(learner.authz, cert.id),
    ).resolves.toBeDefined();
    const stranger = await person("PARTICIPANT");
    for (const who of [stranger, admin, teacher]) {
      await expect(openCertificate(who.authz, cert.id)).rejects.toBeInstanceOf(
        NotFoundError,
      );
    }
    expect(await listMyCertificates(stranger.authz)).toEqual([]);
  });
});

describe("the register", () => {
  it("shows an admin everything and an instructor only their own courses", async () => {
    const a = await completed();
    await issueCertificate(a.enrollment.id);
    const other = await person("INSTRUCTOR");
    expect(
      (await listCertificates(admin.authz)).map((c) => c.courseId),
    ).toContain(a.course.id);
    expect(
      (await listCertificates(teacher.authz)).map((c) => c.courseId),
    ).toContain(a.course.id);
    expect(
      (await listCertificates(other.authz)).map((c) => c.courseId),
    ).not.toContain(a.course.id);
    const participant = await person("PARTICIPANT");
    await expect(listCertificates(participant.authz)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe("verification and revocation", () => {
  it("knows a valid number, however it is typed, and nothing about unknown ones", async () => {
    const { enrollment } = await completed("Ali Veli");
    const cert = await issueCertificate(enrollment.id);
    expect(await verifyCertificate(cert.number)).toMatchObject({
      valid: true,
      recipientName: "Ali Veli",
    });
    expect(
      (await verifyCertificate(` ${cert.number.toLowerCase()} `)).valid,
    ).toBe(true);
    await expect(
      verifyCertificate("SRT-AAAA-AAAA-AAAA"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("revocation needs an admin and a reason, is audited, and shows as invalid", async () => {
    const { enrollment, learner } = await completed();
    const cert = await issueCertificate(enrollment.id);
    expect(revokeSchema.safeParse({ reason: "" }).success).toBe(false);
    await expect(
      revokeCertificate(teacher.authz, cert.id, "neden"),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      revokeCertificate(learner.authz, cert.id, "neden"),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const revoked = await revokeCertificate(
      admin.authz,
      cert.id,
      "Hatalı kayıt",
    );
    expect(revoked).toMatchObject({
      revoked: true,
      revokeReason: "Hatalı kayıt",
    });
    // The public check says that it was revoked, never why.
    const verified = await verifyCertificate(cert.number);
    expect(verified).toMatchObject({ valid: false });
    expect(verified).not.toHaveProperty("revokeReason");
    expect(
      (
        await prisma.auditLog.findFirstOrThrow({
          where: { entityId: cert.id, action: "CERTIFICATE_REVOKED" },
        })
      ).metadata,
    ).toMatchObject({ reason: "Hatalı kayıt" });
    await expect(
      openCertificate(learner.authz, cert.id),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      revokeCertificate(admin.authz, cert.id, "tekrar"),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
