/**
 * The browser tab icon. An administrator uploads PNG, JPEG, WebP (re-encoded
 * to a 64 x 64 PNG, which strips metadata and anything hostile) or an .ico
 * (checked and kept as uploaded: Sharp cannot read the format). SVG is
 * refused like everywhere else, because it can carry script.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { fileTypeFromBuffer } from "file-type";
import sharp from "sharp";
import { prisma } from "@/server/db";
import { FileRejectedError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import { generateStorageKey, getFileStorage } from "@/modules/files";

const KIND = "FAVICON" as const;
const RASTER_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
const SIZE = 64;
const MAX_ICO_BYTES = 512 * 1024;
const MAX_INPUT_PIXELS = 25_000_000;

export interface FaviconInfoDto {
  present: boolean;
  /** Changes whenever the icon does; used to bust the browser's cache. */
  version: string | null;
}

export async function getFaviconInfo(): Promise<FaviconInfoDto> {
  const row = await prisma.brandAsset.findUnique({ where: { kind: KIND } });
  return row
    ? { present: true, version: row.sha256.slice(0, 12) }
    : { present: false, version: null };
}

export async function readFavicon(): Promise<{
  stream: Readable;
  mime: string;
  etag: string;
} | null> {
  const row = await prisma.brandAsset.findUnique({ where: { kind: KIND } });
  if (!row) return null;
  return {
    stream: await getFileStorage().read(row.storageKey),
    mime: row.mime,
    etag: row.sha256,
  };
}

/** The icon shipped with the platform, shown until one is uploaded. */
export function readDefaultFavicon(): Promise<Buffer> {
  return readFile(path.join(process.cwd(), "assets", "default-favicon.ico"));
}

/** Reads an .ico's directory: `00 00 01 00`, image count, then 16 bytes per image. */
function icoSize(data: Buffer): { width: number; height: number } | null {
  if (data.length < 22 || data.readUInt32BE(0) !== 0x00000100) return null;
  const count = data.readUInt16LE(4);
  if (count < 1 || count > 64 || data.length < 6 + count * 16) return null;
  return { width: data[6] || 256, height: data[7] || 256 };
}

async function prepare(input: Buffer) {
  const detected = await fileTypeFromBuffer(input);
  const ico = icoSize(input);
  if (ico && input.length <= MAX_ICO_BYTES) {
    return { data: input, mime: "image/x-icon", ext: ".ico", ...ico };
  }
  if (!detected || !RASTER_MIME.has(detected.mime)) {
    throw new FileRejectedError(
      "Favicon PNG, JPEG, WebP veya ICO olmalıdır. SVG kabul edilmez.",
      "FILE_TYPE_REJECTED",
    );
  }
  try {
    const data = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({
        width: SIZE,
        height: SIZE,
        fit: "contain",
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png()
      .toBuffer();
    return { data, mime: "image/png", ext: ".png", width: SIZE, height: SIZE };
  } catch {
    throw new FileRejectedError(
      "Görsel okunamadı veya çok büyük.",
      "FILE_TYPE_REJECTED",
    );
  }
}

export async function setFavicon(
  input: Buffer,
  actorId: string,
): Promise<FaviconInfoDto> {
  const { data, mime, ext, width, height } = await prepare(input);
  const sha256 = createHash("sha256").update(data).digest("hex");
  const storageKey = generateStorageKey(ext);
  const storage = getFileStorage();
  await storage.save({ key: storageKey, data: Readable.from(data) });

  const previous = await prisma.brandAsset.findUnique({
    where: { kind: KIND },
  });
  await prisma.$transaction(async (tx) => {
    const fields = {
      storageKey,
      mime,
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
        action: "FAVICON_UPDATED",
        entityType: "BrandAsset",
        entityId: KIND,
        metadata: { mime },
      },
      tx,
    );
  });
  if (previous) await storage.delete(previous.storageKey).catch(() => {});
  return getFaviconInfo();
}

export async function removeFavicon(actorId: string): Promise<void> {
  const previous = await prisma.brandAsset.findUnique({
    where: { kind: KIND },
  });
  if (!previous) return;
  await prisma.$transaction(async (tx) => {
    await tx.brandAsset.delete({ where: { kind: KIND } });
    await writeAudit(
      {
        actorId,
        action: "FAVICON_REMOVED",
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
