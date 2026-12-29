/**
 * Job handlers owned by the media module: `VIDEO_TRANSCODE` and the
 * `TEMP_FILE_CLEANUP` sweep (stale upload sessions and their temp files,
 * plus videos that no lesson references any more).
 */
import { rm } from "node:fs/promises";
import { registerJobHandler } from "@/jobs/queue";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { workerLogger as logger } from "@/server/logger";
import { resolveStorageKey } from "@/modules/files";
import { transcodeVideo } from "./transcode";

registerJobHandler("VIDEO_TRANSCODE", async (payload, ctx) => {
  const videoId = (payload as { videoId?: unknown } | null)?.videoId;
  if (typeof videoId !== "string") {
    throw new Error("VIDEO_TRANSCODE payload missing videoId.");
  }
  await transcodeVideo(videoId, ctx);
});

/** A video nobody references is kept this long, in case a replacement upload is being sorted out. */
const ORPHAN_GRACE_HOURS = 24;

export async function sweepMedia(now = new Date()): Promise<{
  sessions: number;
  videos: number;
}> {
  const expired = await prisma.uploadSession.findMany({
    where: { status: "OPEN", expiresAt: { lt: now } },
    select: { id: true },
  });
  for (const { id } of expired) {
    await rm(resolveStorageKey(config.STORAGE_PATH, `tmp/uploads/${id}.part`), {
      force: true,
    });
  }
  if (expired.length) {
    await prisma.uploadSession.updateMany({
      where: { id: { in: expired.map((e) => e.id) } },
      data: { status: "ABORTED" },
    });
  }

  const cutoff = new Date(now.getTime() - ORPHAN_GRACE_HOURS * 3_600_000);
  const orphans = await prisma.video.findMany({
    where: {
      createdAt: { lt: cutoff },
      lessons: { none: {} },
      status: { in: ["READY", "FAILED", "UPLOADED"] },
    },
    select: { id: true },
  });
  for (const { id } of orphans) {
    await rm(resolveStorageKey(config.STORAGE_PATH, `videos/${id}`), {
      recursive: true,
      force: true,
    });
    await prisma.video.delete({ where: { id } });
  }
  return { sessions: expired.length, videos: orphans.length };
}

registerJobHandler("TEMP_FILE_CLEANUP", async () => {
  const result = await sweepMedia();
  if (result.sessions || result.videos) logger.info(result, "media sweep");
});
