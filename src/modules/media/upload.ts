/**
 * Resumable video upload (ADR-008). A session is created for one lesson,
 * the client sends consecutive chunks at explicit offsets, and `complete`
 * validates the assembled file (magic bytes, then ffprobe) before it ever
 * becomes a Video. A chunk is applied only if its offset equals what the
 * server already holds; a mismatch tells the client where to resume.
 */
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat, truncate } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileTypeFromFile } from "file-type";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  ConflictError,
  FileRejectedError,
  NotFoundError,
} from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import type { AuthorizedUser } from "@/modules/authorization";
import { authorizeLessonEdit } from "@/modules/catalog";
import { resolveStorageKey } from "@/modules/files";
import { MediaInvalidError, probe } from "./ffmpeg";

export const CHUNK_BYTES = 8 * 1024 * 1024;
/** A client may send a little more than the advertised chunk size; this is the hard ceiling. */
export const MAX_CHUNK_BYTES = 16 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set([".mp4", ".m4v", ".mov", ".webm", ".mkv"]);
const ALLOWED_MIME = new Set([
  "video/mp4",
  "video/x-m4v",
  "video/quicktime",
  "video/webm",
  "video/x-matroska",
]);

export class OffsetMismatchError extends ConflictError {
  constructor(public readonly receivedBytes: number) {
    super(`Sunucu ${receivedBytes} bayt aldı; oradan devam edin.`);
  }
}

export interface UploadSessionDto {
  id: string;
  sizeBytes: number;
  receivedBytes: number;
  chunkBytes: number;
  status: "OPEN" | "COMPLETE" | "ABORTED";
  videoId: string | null;
}

function tmpKey(sessionId: string): string {
  return `tmp/uploads/${sessionId}.part`;
}

function tmpPath(sessionId: string): string {
  return resolveStorageKey(config.STORAGE_PATH, tmpKey(sessionId));
}

function toDto(row: {
  id: string;
  sizeBytes: bigint;
  receivedBytes: bigint;
  status: "OPEN" | "COMPLETE" | "ABORTED";
  videoId: string | null;
}): UploadSessionDto {
  return {
    id: row.id,
    sizeBytes: Number(row.sizeBytes),
    receivedBytes: Number(row.receivedBytes),
    chunkBytes: CHUNK_BYTES,
    status: row.status,
    videoId: row.videoId,
  };
}

/** Never trust a client-supplied name beyond display: strip paths and control characters. */
function displayName(name: string): string {
  return (
    path
      .basename(name)
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .slice(0, 200) || "video"
  );
}

export async function createUploadSession(
  authz: AuthorizedUser,
  input: { lessonId: string; filename: string; sizeBytes: number },
): Promise<UploadSessionDto> {
  await authorizeLessonEdit(authz, input.lessonId);

  const ext = path.extname(input.filename).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new FileRejectedError(
      "Desteklenen biçimler: MP4, M4V, MOV, WebM, MKV.",
      "FILE_TYPE_REJECTED",
    );
  }
  const max = config.UPLOAD_MAX_GB * 1024 ** 3;
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes <= 0) {
    throw new FileRejectedError("Dosya boş.", "UPLOAD_FAILED");
  }
  if (input.sizeBytes > max) {
    throw new FileRejectedError(
      `Dosya çok büyük. Üst sınır ${config.UPLOAD_MAX_GB} GB.`,
      "FILE_TOO_LARGE",
    );
  }

  const row = await prisma.uploadSession.create({
    data: {
      userId: authz.id,
      lessonId: input.lessonId,
      filename: displayName(input.filename),
      sizeBytes: BigInt(input.sizeBytes),
      expiresAt: new Date(Date.now() + config.UPLOAD_TMP_TTL_MINUTES * 60_000),
    },
  });
  await mkdir(path.dirname(tmpPath(row.id)), { recursive: true });
  return toDto(row);
}

async function ownSession(userId: string, id: string) {
  const row = await prisma.uploadSession.findUnique({ where: { id } });
  // Someone else's session looks exactly like one that does not exist.
  if (!row || row.userId !== userId) throw new NotFoundError();
  return row;
}

export async function getUploadSession(
  authz: AuthorizedUser,
  id: string,
): Promise<UploadSessionDto> {
  return toDto(await ownSession(authz.id, id));
}

/**
 * Appends one chunk. The session row is locked for the duration so two
 * concurrent chunks cannot interleave; a failed write is truncated back to
 * the previous offset so the file never holds a partial chunk.
 */
export async function appendChunk(
  authz: AuthorizedUser,
  id: string,
  offset: number,
  body: ReadableStream<Uint8Array> | null,
  declaredLength: number | null,
): Promise<UploadSessionDto> {
  if (!body) throw new FileRejectedError("Parça boş.", "UPLOAD_FAILED");
  if (declaredLength !== null && declaredLength > MAX_CHUNK_BYTES) {
    throw new FileRejectedError("Parça çok büyük.", "FILE_TOO_LARGE");
  }
  await ownSession(authz.id, id);

  return prisma.$transaction(
    async (tx) => {
      const [row] = await tx.$queryRaw<
        {
          sizeBytes: bigint;
          receivedBytes: bigint;
          status: string;
          userId: string;
        }[]
      >`SELECT "sizeBytes", "receivedBytes", status::text AS status, "userId" FROM "UploadSession" WHERE id = ${id}::uuid FOR UPDATE`;
      if (!row || row.userId !== authz.id) throw new NotFoundError();
      if (row.status !== "OPEN") {
        throw new ConflictError("Bu yükleme artık açık değil.");
      }
      const received = Number(row.receivedBytes);
      if (offset !== received) throw new OffsetMismatchError(received);

      const file = tmpPath(id);
      let written = 0;
      const counter = new TransformCounter(
        Number(row.sizeBytes) - received,
        MAX_CHUNK_BYTES,
        (n) => (written = n),
      );
      try {
        await pipeline(
          Readable.fromWeb(body as never),
          counter,
          createWriteStream(file, { flags: "a" }),
        );
      } catch (error) {
        await truncate(file, received).catch(() => {});
        if (error instanceof FileRejectedError) throw error;
        throw new FileRejectedError(
          "Parça alınamadı; tekrar deneyin.",
          "UPLOAD_FAILED",
        );
      }
      if (written === 0) {
        await truncate(file, received).catch(() => {});
        throw new FileRejectedError("Parça boş.", "UPLOAD_FAILED");
      }
      const updated = await tx.uploadSession.update({
        where: { id },
        data: { receivedBytes: BigInt(received + written) },
      });
      return toDto(updated);
    },
    { timeout: 120_000 },
  );
}

/** Counts bytes and refuses a chunk that exceeds the per-chunk ceiling or the bytes the session still expects. */
class TransformCounter extends Transform {
  private total = 0;
  constructor(
    private readonly remaining: number,
    private readonly chunkLimit: number,
    private readonly onDone: (n: number) => void,
  ) {
    super();
  }
  override _transform(
    chunk: Buffer,
    _enc: BufferEncoding,
    cb: TransformCallback,
  ) {
    this.total += chunk.length;
    if (this.total > this.chunkLimit) {
      cb(new FileRejectedError("Parça çok büyük.", "FILE_TOO_LARGE"));
    } else if (this.total > this.remaining) {
      cb(
        new FileRejectedError(
          "Parça, bildirilen dosya boyutunu aşıyor.",
          "UPLOAD_FAILED",
        ),
      );
    } else {
      cb(null, chunk);
    }
  }
  override _flush(cb: TransformCallback) {
    this.onDone(this.total);
    cb();
  }
}

/**
 * Validates the assembled file and turns it into a Video attached to the
 * lesson, then queues the transcode. Nothing reaches `Video` unless the
 * content really is a playable video of an allowed type.
 */
export async function completeUpload(
  authz: AuthorizedUser,
  id: string,
): Promise<{ videoId: string }> {
  const session = await ownSession(authz.id, id);
  if (session.status === "COMPLETE" && session.videoId) {
    return { videoId: session.videoId }; // retry-safe
  }
  if (session.status !== "OPEN")
    throw new ConflictError("Bu yükleme artık açık değil.");
  if (session.receivedBytes !== session.sizeBytes) {
    throw new ConflictError(
      `Yükleme tamamlanmadı: ${session.receivedBytes}/${session.sizeBytes} bayt alındı.`,
    );
  }
  await authorizeLessonEdit(authz, session.lessonId);

  const file = tmpPath(id);
  const reject = async (
    message: string,
    code: "FILE_TYPE_REJECTED" | "UPLOAD_FAILED",
  ) => {
    await rm(file, { force: true });
    await prisma.uploadSession.update({
      where: { id },
      data: { status: "ABORTED" },
    });
    return new FileRejectedError(message, code);
  };

  if ((await stat(file)).size !== Number(session.sizeBytes)) {
    throw await reject(
      "Dosya yükleme sırasında bozuldu; tekrar yükleyin.",
      "UPLOAD_FAILED",
    );
  }
  const detected = await fileTypeFromFile(file);
  if (!detected || !ALLOWED_MIME.has(detected.mime)) {
    throw await reject(
      "Dosyanın içeriği desteklenen bir video biçimi değil.",
      "FILE_TYPE_REJECTED",
    );
  }
  let info;
  try {
    info = await probe(file);
  } catch (error) {
    if (error instanceof MediaInvalidError)
      throw await reject(error.message, "FILE_TYPE_REJECTED");
    throw error;
  }
  if (info.durationSec > config.MAX_VIDEO_MINUTES * 60) {
    throw await reject(
      `Video çok uzun. Üst sınır ${config.MAX_VIDEO_MINUTES} dakika.`,
      "FILE_TYPE_REJECTED",
    );
  }

  const ext = path.extname(session.filename).toLowerCase();
  const videoId = await prisma.$transaction(async (tx) => {
    const video = await tx.video.create({
      data: {
        uploaderId: authz.id,
        originalName: session.filename,
        originalBytes: session.sizeBytes,
        durationSec: info.durationSec,
        width: info.width,
        height: info.height,
      },
    });
    const key = `videos/${video.id}/original${ext}`;
    await tx.video.update({
      where: { id: video.id },
      data: { originalKey: key },
    });
    await tx.lesson.update({
      where: { id: session.lessonId },
      data: { videoId: video.id },
    });
    await tx.uploadSession.update({
      where: { id },
      data: { status: "COMPLETE", videoId: video.id },
    });
    await tx.backgroundJob.create({
      data: {
        type: "VIDEO_TRANSCODE",
        payload: { videoId: video.id } as Prisma.InputJsonObject,
        maxAttempts: 2,
        idempotencyKey: `transcode:${video.id}`,
      },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "VIDEO_UPLOADED",
        entityType: "Video",
        entityId: video.id,
        metadata: {
          lessonId: session.lessonId,
          bytes: Number(session.sizeBytes),
        },
      },
      tx,
    );
    return video.id;
  });

  const dest = resolveStorageKey(
    config.STORAGE_PATH,
    `videos/${videoId}/original${ext}`,
  );
  await mkdir(path.dirname(dest), { recursive: true });
  await rename(file, dest);
  return { videoId };
}

export async function abortUpload(
  authz: AuthorizedUser,
  id: string,
): Promise<void> {
  const session = await ownSession(authz.id, id);
  if (session.status !== "OPEN") return;
  await rm(tmpPath(id), { force: true });
  await prisma.uploadSession.update({
    where: { id },
    data: { status: "ABORTED" },
  });
}
