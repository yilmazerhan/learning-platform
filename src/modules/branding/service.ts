/**
 * Platform name and logo. The name lives in `SystemSetting`
 * (`platform.name`, seeded from APP_NAME once). The logo is re-encoded to
 * PNG through Sharp, which strips metadata and any hostile payload; SVG is
 * rejected outright because it is a script container (SECURITY.md).
 */
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { fileTypeFromBuffer } from "file-type";
import sharp from "sharp";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { FileRejectedError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import { generateStorageKey, getFileStorage } from "@/modules/files";

const NAME_KEY = "platform.name";
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_DIMENSION = 512;
const MAX_INPUT_PIXELS = 25_000_000;

export async function getPlatformName(): Promise<string> {
  const row = await prisma.systemSetting.findUnique({
    where: { key: NAME_KEY },
    select: { value: true },
  });
  return row?.value?.trim() || config.APP_NAME;
}

export async function updatePlatformName(
  name: string,
  actorId: string,
): Promise<string> {
  const before = await getPlatformName();
  await prisma.$transaction(async (tx) => {
    await tx.systemSetting.upsert({
      where: { key: NAME_KEY },
      create: {
        key: NAME_KEY,
        type: "STRING",
        category: "branding",
        value: name,
        updatedById: actorId,
      },
      update: { value: name, updatedById: actorId },
    });
    await writeAudit(
      {
        actorId,
        action: "PLATFORM_NAME_UPDATED",
        entityType: "SystemSetting",
        entityId: NAME_KEY,
        metadata: { before, after: name },
      },
      tx,
    );
  });
  return name;
}

export interface LogoInfoDto {
  present: boolean;
  width: number | null;
  height: number | null;
  /** Changes whenever the logo does; used as a cache-busting query value. */
  version: string | null;
}

export async function getLogoInfo(): Promise<LogoInfoDto> {
  const row = await prisma.brandAsset.findUnique({ where: { kind: "LOGO" } });
  if (!row) return { present: false, width: null, height: null, version: null };
  return {
    present: true,
    width: row.width,
    height: row.height,
    version: row.sha256.slice(0, 12),
  };
}

export async function readLogo(): Promise<{
  stream: Readable;
  mime: string;
  etag: string;
} | null> {
  const row = await prisma.brandAsset.findUnique({ where: { kind: "LOGO" } });
  if (!row) return null;
  const stream = await getFileStorage().read(row.storageKey);
  return { stream, mime: row.mime, etag: row.sha256 };
}

async function toLogoPng(input: Buffer) {
  const detected = await fileTypeFromBuffer(input);
  if (!detected || !ALLOWED_MIME.has(detected.mime)) {
    throw new FileRejectedError(
      "Logo PNG, JPEG veya WebP olmalıdır. SVG kabul edilmez.",
      "FILE_TYPE_REJECTED",
    );
  }
  try {
    return await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({
        width: MAX_DIMENSION,
        height: MAX_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png()
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw new FileRejectedError(
      "Görsel okunamadı veya çok büyük.",
      "FILE_TYPE_REJECTED",
    );
  }
}

export async function setLogo(
  input: Buffer,
  actorId: string,
): Promise<LogoInfoDto> {
  const { data, info } = await toLogoPng(input);
  const sha256 = createHash("sha256").update(data).digest("hex");
  const storageKey = generateStorageKey(".png");
  const storage = getFileStorage();
  await storage.save({ key: storageKey, data: Readable.from(data) });

  const previous = await prisma.brandAsset.findUnique({
    where: { kind: "LOGO" },
  });
  await prisma.$transaction(async (tx) => {
    await tx.brandAsset.upsert({
      where: { kind: "LOGO" },
      create: {
        kind: "LOGO",
        storageKey,
        mime: "image/png",
        width: info.width,
        height: info.height,
        sha256,
        updatedById: actorId,
      },
      update: {
        storageKey,
        mime: "image/png",
        width: info.width,
        height: info.height,
        sha256,
        updatedById: actorId,
      },
    });
    await writeAudit(
      {
        actorId,
        action: "LOGO_UPDATED",
        entityType: "BrandAsset",
        entityId: "LOGO",
        metadata: { width: info.width, height: info.height },
      },
      tx,
    );
  });
  if (previous) await storage.delete(previous.storageKey).catch(() => {});
  return getLogoInfo();
}

export async function removeLogo(actorId: string): Promise<void> {
  const previous = await prisma.brandAsset.findUnique({
    where: { kind: "LOGO" },
  });
  if (!previous) return;
  await prisma.$transaction(async (tx) => {
    await tx.brandAsset.delete({ where: { kind: "LOGO" } });
    await writeAudit(
      {
        actorId,
        action: "LOGO_REMOVED",
        entityType: "BrandAsset",
        entityId: "LOGO",
      },
      tx,
    );
  });
  await getFileStorage()
    .delete(previous.storageKey)
    .catch(() => {});
}
