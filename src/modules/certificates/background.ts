/**
 * The certificate background: one PDF page the administrator designs outside
 * the platform (borders, artwork) and uploads from Ayarlar → Sertifika. It is
 * drawn behind the text of every certificate issued afterwards.
 *
 * The upload is never stored as sent. Only the first page is copied into a
 * fresh document, which drops document-level scripts, attachments and forms;
 * at render time `embedPage` takes just the page's drawing instructions, so
 * annotations and their actions never reach a certificate.
 */
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { fileTypeFromBuffer } from "file-type";
import { PDFDocument } from "pdf-lib";
import { prisma } from "@/server/db";
import { FileRejectedError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import { generateStorageKey, getFileStorage } from "@/modules/files";

export const MAX_BACKGROUND_BYTES = 5 * 1024 * 1024;
/** A4 landscape is 842 × 595 pt; the text layout is laid out for that shape. */
const MAX_PAGE_POINTS = 2000;
const KIND = "CERTIFICATE_TEMPLATE" as const;

export interface BackgroundInfoDto {
  present: boolean;
  /** Page size in PDF points (1/72 inch). */
  width: number | null;
  height: number | null;
  /** Changes whenever the file does. */
  version: string | null;
}

const NONE: BackgroundInfoDto = {
  present: false,
  width: null,
  height: null,
  version: null,
};

export async function getBackgroundInfo(): Promise<BackgroundInfoDto> {
  const row = await prisma.brandAsset.findUnique({ where: { kind: KIND } });
  if (!row) return NONE;
  return {
    present: true,
    width: row.width,
    height: row.height,
    version: row.sha256.slice(0, 12),
  };
}

/** The stored PDF, or null when no background is set. */
export async function readBackground(): Promise<Buffer | null> {
  const row = await prisma.brandAsset.findUnique({ where: { kind: KIND } });
  if (!row) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of await getFileStorage().read(row.storageKey)) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function sanitise(input: Buffer) {
  const detected = await fileTypeFromBuffer(input);
  if (detected?.mime !== "application/pdf") {
    throw new FileRejectedError(
      "Şablon bir PDF dosyası olmalıdır.",
      "FILE_TYPE_REJECTED",
    );
  }
  let source: PDFDocument;
  try {
    source = await PDFDocument.load(input, { ignoreEncryption: false });
  } catch {
    throw new FileRejectedError(
      "PDF okunamadı. Parola korumalı veya bozuk olabilir.",
      "FILE_TYPE_REJECTED",
    );
  }
  if (source.getPageCount() < 1) {
    throw new FileRejectedError("PDF'te sayfa yok.", "FILE_TYPE_REJECTED");
  }
  const { width, height } = source.getPage(0).getSize();
  if (width < height) {
    throw new FileRejectedError(
      "Şablon yatay (landscape) olmalıdır. Önerilen boyut A4 yatay: 297 × 210 mm.",
      "FILE_TYPE_REJECTED",
    );
  }
  if (width > MAX_PAGE_POINTS || height > MAX_PAGE_POINTS) {
    throw new FileRejectedError(
      "PDF sayfası çok büyük. A4 yatay önerilir.",
      "FILE_TYPE_REJECTED",
    );
  }
  const clean = await PDFDocument.create();
  const [page] = await clean.copyPages(source, [0]);
  clean.addPage(page);
  // Certificates draw this page and save the result; a page without content makes
  // that fail later, for every certificate (PT-3): prove it works now.
  try {
    const probe = await PDFDocument.create();
    probe.addPage([10, 10]).drawPage(await probe.embedPage(clean.getPage(0)));
    await probe.save(); // the page is only really embedded when the document is saved
  } catch {
    throw new FileRejectedError(
      "Şablon sayfası boş veya çizilemiyor. İçeriği olan bir sayfa yükleyin.",
      "FILE_TYPE_REJECTED",
    );
  }
  return {
    data: Buffer.from(await clean.save()),
    width: Math.round(width),
    height: Math.round(height),
  };
}

export async function setBackground(
  input: Buffer,
  actorId: string,
): Promise<BackgroundInfoDto> {
  const { data, width, height } = await sanitise(input);
  const sha256 = createHash("sha256").update(data).digest("hex");
  const storageKey = generateStorageKey(".pdf");
  const storage = getFileStorage();
  await storage.save({ key: storageKey, data: Readable.from(data) });

  const previous = await prisma.brandAsset.findUnique({
    where: { kind: KIND },
  });
  await prisma.$transaction(async (tx) => {
    const fields = {
      storageKey,
      mime: "application/pdf",
      width,
      height,
      sha256,
      updatedById: actorId,
    };
    await tx.brandAsset.upsert({
      where: { kind: KIND },
      create: { kind: KIND, ...fields },
      update: fields,
    });
    await writeAudit(
      {
        actorId,
        action: "CERTIFICATE_BACKGROUND_UPDATED",
        entityType: "BrandAsset",
        entityId: KIND,
        metadata: { width, height },
      },
      tx,
    );
  });
  if (previous) await storage.delete(previous.storageKey).catch(() => {});
  return getBackgroundInfo();
}

export async function removeBackground(actorId: string): Promise<void> {
  const previous = await prisma.brandAsset.findUnique({
    where: { kind: KIND },
  });
  if (!previous) return;
  await prisma.$transaction(async (tx) => {
    await tx.brandAsset.delete({ where: { kind: KIND } });
    await writeAudit(
      {
        actorId,
        action: "CERTIFICATE_BACKGROUND_REMOVED",
        entityType: "BrandAsset",
        entityId: KIND,
      },
      tx,
    );
  });
  await getFileStorage()
    .delete(previous.storageKey)
    .catch(() => {});
}
