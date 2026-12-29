/**
 * Certificates. Issuing is idempotent (one per enrollment, enforced by a unique
 * key) and runs in the worker. The PDF is downloadable only by its owner;
 * managers see the register, an admin can revoke with a reason.
 */
import { randomInt } from "node:crypto";
import { Readable } from "node:stream";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { ConflictError, NotFoundError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import { assert, type AuthorizedUser } from "@/modules/authorization";
import { reconcileCompletions } from "@/modules/assessments";
import { getFileStorage } from "@/modules/files";
import { getPlatformName, readLogo } from "@/modules/branding";
import { writeNotification } from "@/modules/notifications";
import { readBackground } from "./background";
import { capitalizeName, renderCertificate } from "./render";

// No 0/O/1/I/L: numbers get read aloud and typed in.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function newCertificateNumber(): string {
  const group = () =>
    Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(
      "",
    );
  return `SRT-${group()}-${group()}-${group()}`;
}

export interface CertificateDto {
  id: string;
  number: string;
  courseId: string;
  courseTitle: string;
  recipientName: string;
  issuedAt: string;
  revoked: boolean;
  revokedAt: string | null;
  revokeReason: string | null;
  ready: boolean;
}

type Row = {
  id: string;
  number: string;
  courseId: string;
  courseTitle: string;
  recipientName: string;
  issuedAt: Date;
  revokedAt: Date | null;
  revokeReason: string | null;
  storageKey: string | null;
};

const toDto = (c: Row): CertificateDto => ({
  id: c.id,
  number: c.number,
  courseId: c.courseId,
  courseTitle: c.courseTitle,
  recipientName: capitalizeName(c.recipientName),
  issuedAt: c.issuedAt.toISOString(),
  revoked: c.revokedAt !== null,
  revokedAt: c.revokedAt?.toISOString() ?? null,
  revokeReason: c.revokeReason,
  ready: c.storageKey !== null,
});

// ------------------------------------------------------------- template

export async function getTemplate() {
  return prisma.certificateTemplate.upsert({
    where: { id: 1 },
    create: { id: 1 },
    update: {},
  });
}

export async function updateTemplate(
  authz: AuthorizedUser,
  input: {
    heading: string;
    body: string;
    signerName: string;
    signerTitle: string;
  },
) {
  assert(authz, "SETTINGS_EDIT");
  await prisma.$transaction(async (tx) => {
    await tx.certificateTemplate.upsert({
      where: { id: 1 },
      create: { id: 1, ...input },
      update: input,
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "CERTIFICATE_TEMPLATE_UPDATED",
        entityType: "CertificateTemplate",
        entityId: "1",
      },
      tx,
    );
  });
  return getTemplate();
}

/** A sample certificate drawn with the saved wording and background, for the administrator to check the layout. Nothing is stored. */
export async function renderTemplatePreview(): Promise<Buffer> {
  const template = await getTemplate();
  const logo = await readLogo();
  return renderCertificate({
    heading: template.heading,
    body: template.body,
    recipientName: "Ayşe Yılmaz",
    courseTitle: "Örnek Eğitim",
    issuedAt: new Date(),
    number: "ORNEK-0000-0000",
    verifyUrl: `${config.APP_URL}/verify/ORNEK-0000-0000`,
    platformName: await getPlatformName(),
    signerName: template.signerName,
    signerTitle: template.signerTitle,
    logoPng: logo ? await streamToBuffer(logo.stream) : null,
    backgroundPdf: await readBackground(),
  });
}

// -------------------------------------------------------------- issuing

/** Creates and renders the certificate of a completed enrollment. Safe to run again after a failure. */
export async function issueCertificate(
  enrollmentId: string,
): Promise<CertificateDto> {
  const enrollment = await prisma.enrollment.findUnique({
    where: { id: enrollmentId },
    include: {
      user: { select: { displayName: true } },
      version: { select: { title: true } },
      course: { select: { status: true } },
    },
  });
  if (!enrollment || enrollment.status !== "COMPLETED")
    throw new ConflictError("Kayıt tamamlanmamış; sertifika verilemez.");
  // A withdrawn (archived) course issues no new certificates.
  if (enrollment.course.status !== "ACTIVE")
    throw new ConflictError("Kurs arşivlenmiş; sertifika verilemez.");

  let cert = await prisma.certificate.findUnique({ where: { enrollmentId } });
  if (!cert) {
    for (let attempt = 0; attempt < 5 && !cert; attempt++) {
      try {
        cert = await prisma.$transaction(async (tx) => {
          const created = await tx.certificate.create({
            data: {
              enrollmentId,
              userId: enrollment.userId,
              courseId: enrollment.courseId,
              versionId: enrollment.versionId,
              number: newCertificateNumber(),
              recipientName: capitalizeName(enrollment.user.displayName),
              courseTitle: enrollment.version.title,
              issuedAt: enrollment.completedAt ?? new Date(),
            },
          });
          await writeAudit(
            {
              actorId: null,
              action: "CERTIFICATE_ISSUED",
              entityType: "Certificate",
              entityId: created.id,
              metadata: {
                number: created.number,
                userId: created.userId,
                courseId: created.courseId,
              },
            },
            tx,
          );
          return created;
        });
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code !== "P2002") throw err;
        // Either the number collided (retry) or a parallel run issued it first.
        cert = await prisma.certificate.findUnique({ where: { enrollmentId } });
      }
    }
    if (!cert) throw new Error("certificate number allocation failed");
  }

  if (!cert.storageKey) {
    const template = await getTemplate();
    const logo = await readLogo();
    const logoPng = logo ? await streamToBuffer(logo.stream) : null;
    const backgroundPdf = await readBackground();
    const pdf = await renderCertificate({
      heading: template.heading,
      body: template.body,
      recipientName: cert.recipientName,
      courseTitle: cert.courseTitle,
      issuedAt: cert.issuedAt,
      number: cert.number,
      verifyUrl: `${config.APP_URL}/verify/${cert.number}`,
      platformName: await getPlatformName(),
      signerName: template.signerName,
      signerTitle: template.signerTitle,
      logoPng,
      backgroundPdf,
    });
    const key = `certificates/${cert.id}.pdf`;
    await getFileStorage().save({ key, data: Readable.from(pdf) });
    // Several runs may render at once; only the one that records the file notifies.
    const claimed = await prisma.certificate.updateMany({
      where: { id: cert.id, storageKey: null },
      data: { storageKey: key },
    });
    cert = await prisma.certificate.findUniqueOrThrow({
      where: { id: cert.id },
    });
    if (claimed.count === 1) {
      await writeNotification({
        recipientId: cert.userId,
        type: "CERTIFICATE_ISSUED",
        title: "Sertifikanız hazır",
        body: `"${cert.courseTitle}" eğitimi için sertifikanız hazır.`,
        entityType: "certificates",
        entityId: cert.id,
      });
    }
  }
  return toDto(cert);
}

/**
 * Recovery for certificate issuing: every COMPLETED enrollment of an active
 * course that has no rendered certificate gets its CERTIFICATE_RENDER job
 * queued again. The job key is one per enrollment, so a job that died (or
 * succeeded without leaving a file) is put back to PENDING instead of
 * creating a duplicate; one that is waiting or running is left alone.
 * Also completes enrollments stuck ACTIVE with every section passed.
 * Returns how many jobs were queued.
 */
export async function reconcileCertificates(limit = 200): Promise<number> {
  await reconcileCompletions();
  const missing = await prisma.enrollment.findMany({
    where: {
      status: "COMPLETED",
      course: { status: "ACTIVE" },
      OR: [
        { certificate: null },
        { certificate: { storageKey: null, revokedAt: null } },
      ],
    },
    select: { id: true },
    orderBy: { completedAt: "asc" },
    take: limit,
  });
  let queued = 0;
  for (const { id } of missing) {
    const idempotencyKey = `certificate:${id}`;
    const job = await prisma.backgroundJob.findUnique({
      where: { idempotencyKey },
      select: { id: true, status: true },
    });
    if (!job) {
      try {
        await prisma.backgroundJob.create({
          data: {
            type: "CERTIFICATE_RENDER",
            payload: { enrollmentId: id },
            idempotencyKey,
          },
        });
        queued++;
      } catch (err) {
        if ((err as { code?: string }).code !== "P2002") throw err;
      }
    } else if (job.status === "DEAD" || job.status === "SUCCEEDED") {
      // Only a job still in that status is reset: a concurrent run wins.
      const reset = await prisma.backgroundJob.updateMany({
        where: { id: job.id, status: job.status },
        data: {
          status: "PENDING",
          attempts: 0,
          scheduledAt: new Date(),
          lockedBy: null,
          lockedAt: null,
          completedAt: null,
        },
      });
      queued += reset.count;
    }
  }
  return queued;
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of stream) parts.push(Buffer.from(c));
  return Buffer.concat(parts);
}

// ---------------------------------------------------------- reading

export async function listMyCertificates(
  authz: AuthorizedUser,
): Promise<CertificateDto[]> {
  const rows = await prisma.certificate.findMany({
    where: { userId: authz.id },
    orderBy: { issuedAt: "desc" },
  });
  return rows.map(toDto);
}

/** The register: an admin sees all, an instructor those of the courses they teach. */
export async function listCertificates(
  authz: AuthorizedUser,
): Promise<(CertificateDto & { userId: string })[]> {
  assert(authz, "COURSE_VIEW");
  const all = authz.permissions.has("COURSE_MANAGE_ALL");
  const rows = await prisma.certificate.findMany({
    where: all
      ? {}
      : {
          courseId: {
            in: (
              await prisma.course.findMany({
                where: {
                  OR: [
                    { ownerId: authz.id },
                    { instructors: { some: { userId: authz.id } } },
                  ],
                },
                select: { id: true },
              })
            ).map((c) => c.id),
          },
        },
    orderBy: { issuedAt: "desc" },
    take: 500,
  });
  return rows.map((r) => ({ ...toDto(r), userId: r.userId }));
}

/** The PDF, for its owner only. Everyone else gets "not found". */
export async function openCertificate(authz: AuthorizedUser, id: string) {
  const cert = await prisma.certificate.findFirst({
    where: { id, userId: authz.id },
  });
  if (!cert?.storageKey) throw new NotFoundError();
  if (cert.revokedAt) throw new ConflictError("Bu sertifika iptal edilmiş.");
  const storage = getFileStorage();
  return {
    stream: await storage.read(cert.storageKey),
    size: (await storage.stat(cert.storageKey)).byteSize,
    filename: `sertifika-${cert.number}.pdf`,
  };
}

export async function revokeCertificate(
  authz: AuthorizedUser,
  id: string,
  reason: string,
): Promise<CertificateDto> {
  assert(authz, "COURSE_MANAGE_ALL");
  const cert = await prisma.certificate.findUnique({ where: { id } });
  if (!cert) throw new NotFoundError();
  if (cert.revokedAt) throw new ConflictError("Sertifika zaten iptal edilmiş.");
  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.certificate.update({
      where: { id },
      data: {
        revokedAt: new Date(),
        revokedById: authz.id,
        revokeReason: reason,
      },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "CERTIFICATE_REVOKED",
        entityType: "Certificate",
        entityId: id,
        metadata: { number: cert.number, reason },
      },
      tx,
    );
    return u;
  });
  return toDto(updated);
}

export interface VerificationDto {
  valid: boolean;
  number: string;
  recipientName: string;
  courseTitle: string;
  issuedAt: string;
  revokedAt: string | null;
}

/** For any signed-in person: is this number a real, current certificate? Unknown numbers are simply "not found". */
export async function verifyCertificate(
  number: string,
): Promise<VerificationDto> {
  const cert = await prisma.certificate.findUnique({
    where: { number: number.replaceAll("\u0000", "").trim().toUpperCase() },
  });
  if (!cert) throw new NotFoundError();
  return {
    valid: cert.revokedAt === null,
    number: cert.number,
    recipientName: capitalizeName(cert.recipientName),
    courseTitle: cert.courseTitle,
    issuedAt: cert.issuedAt.toISOString(),
    revokedAt: cert.revokedAt?.toISOString() ?? null,
  };
}
