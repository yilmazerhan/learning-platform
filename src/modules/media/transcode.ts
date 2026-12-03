/**
 * `VIDEO_TRANSCODE`: turns the uploaded original into an HLS ladder plus a
 * poster. Idempotent on purpose: a job that is retried, or reclaimed after
 * a worker crash, wipes whatever a previous attempt left and starts clean.
 */
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { workerLogger as logger } from "@/server/logger";
import type { JobContext } from "@/jobs/queue";
import { resolveStorageKey } from "@/modules/files";
import {
  bitrateFor,
  extractPoster,
  MediaInvalidError,
  planRenditions,
  probe,
  transcodeToHls,
} from "./ffmpeg";

const HEARTBEAT_EVERY_MS = 30_000;
const PROGRESS_STEP = 3;

export async function transcodeVideo(
  videoId: string,
  ctx?: JobContext,
): Promise<void> {
  const video = await prisma.video.findUnique({ where: { id: videoId } });
  if (!video) return; // the video was deleted while the job waited
  if (!video.originalKey) {
    await fail(videoId, "Orijinal dosya bulunamadı.");
    return;
  }

  const input = resolveStorageKey(config.STORAGE_PATH, video.originalKey);
  const hlsPrefix = `videos/${videoId}/hls`;
  const outDir = resolveStorageKey(config.STORAGE_PATH, hlsPrefix);
  const posterKey = `videos/${videoId}/poster.jpg`;

  await prisma.video.update({
    where: { id: videoId },
    data: { status: "PROCESSING", progressPercent: 0, error: null },
  });

  try {
    const info = await probe(input);
    const heights = planRenditions(info.height, config.HLS_RENDITIONS);

    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });

    let lastPercent = 0;
    let lastBeat = Date.now();
    await transcodeToHls({
      input,
      outDir,
      heights,
      hasAudio: info.hasAudio,
      durationSec: info.durationSec,
      onProgress: (fraction) => {
        const percent = Math.floor(fraction * 100);
        const now = Date.now();
        if (percent >= lastPercent + PROGRESS_STEP) {
          lastPercent = percent;
          void prisma.video
            .update({
              where: { id: videoId },
              data: { progressPercent: percent },
            })
            .catch(() => {});
        }
        if (ctx && now - lastBeat >= HEARTBEAT_EVERY_MS) {
          lastBeat = now;
          void ctx.heartbeat().catch(() => {});
        }
      },
    });

    // The master playlist must really exist and name every rendition we planned.
    const master = await readFile(path.join(outDir, "master.m3u8"), "utf8");
    if ((master.match(/#EXT-X-STREAM-INF/g) ?? []).length !== heights.length) {
      throw new MediaInvalidError("Ana oynatma listesi eksik üretildi.");
    }

    await extractPoster(
      input,
      resolveStorageKey(config.STORAGE_PATH, posterKey),
      info.durationSec,
    );

    await prisma.video.update({
      where: { id: videoId },
      data: {
        status: "READY",
        progressPercent: 100,
        hlsPrefix,
        posterKey,
        durationSec: info.durationSec,
        width: info.width,
        height: info.height,
        renditions: heights.map((height) => ({
          height,
          bandwidth: bitrateFor(height),
        })),
        error: null,
        ...(config.KEEP_ORIGINAL_VIDEOS ? {} : { originalKey: null }),
      },
    });
    if (!config.KEEP_ORIGINAL_VIDEOS) await rm(input, { force: true });
    logger.info({ videoId, heights }, "video transcoded");
  } catch (error) {
    const message =
      error instanceof MediaInvalidError
        ? error.message
        : `Beklenmeyen hata: ${error instanceof Error ? error.message : String(error)}`;
    await rm(outDir, { recursive: true, force: true }).catch(() => {});
    await fail(videoId, message);
    throw error; // lets the queue retry once before giving up
  }
}

async function fail(videoId: string, message: string) {
  await prisma.video.update({
    where: { id: videoId },
    data: { status: "FAILED", error: message.slice(0, 500) },
  });
}
