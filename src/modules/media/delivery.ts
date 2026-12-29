/**
 * Serves a video's HLS files, poster and subtitles. Every request is
 * authorized here (no signed URLs, no public directory): the application
 * streams the bytes itself.
 */
import type { Readable } from "node:stream";
import { prisma } from "@/server/db";
import { NotFoundError } from "@/server/http/handler";
import type { AuthorizedUser } from "@/modules/authorization";
import { getFileStorage } from "@/modules/files";
import { canAccessVideo } from "./service";

export interface DeliveredFile {
  stream: Readable;
  size: number;
  contentType: string;
  /** Playlists change while a video is being prepared; segments never do. */
  immutable: boolean;
}

// Only names the transcoder produces. Anything else is a 404, which also
// closes off path traversal before the storage layer ever sees the string.
const HLS_FILE =
  /^(master\.m3u8|v\d{1,2}\/index\.m3u8|v\d{1,2}\/seg_\d{5}\.ts)$/;
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

async function readyVideo(authz: AuthorizedUser, videoId: string) {
  const video = await prisma.video.findUnique({ where: { id: videoId } });
  if (!video || !(await canAccessVideo(authz, video)))
    throw new NotFoundError();
  return video;
}

async function open(
  key: string,
  contentType: string,
  immutable: boolean,
): Promise<DeliveredFile> {
  const storage = getFileStorage();
  if (!(await storage.exists(key))) throw new NotFoundError();
  const { byteSize: size } = await storage.stat(key);
  return { stream: await storage.read(key), size, contentType, immutable };
}

export async function openHlsFile(
  authz: AuthorizedUser,
  videoId: string,
  relativePath: string,
): Promise<DeliveredFile> {
  if (!HLS_FILE.test(relativePath)) throw new NotFoundError();
  const video = await readyVideo(authz, videoId);
  if (video.status !== "READY") throw new NotFoundError();
  const isPlaylist = relativePath.endsWith(".m3u8");
  return open(
    `videos/${video.id}/hls/${relativePath}`,
    isPlaylist ? "application/vnd.apple.mpegurl" : "video/mp2t",
    !isPlaylist,
  );
}

export async function openPoster(
  authz: AuthorizedUser,
  videoId: string,
): Promise<DeliveredFile> {
  const video = await readyVideo(authz, videoId);
  if (!video.posterKey) throw new NotFoundError();
  return open(video.posterKey, "image/jpeg", true);
}

export async function openSubtitle(
  authz: AuthorizedUser,
  videoId: string,
  language: string,
): Promise<DeliveredFile> {
  if (!LANGUAGE.test(language)) throw new NotFoundError();
  const video = await readyVideo(authz, videoId);
  const row = await prisma.subtitle.findUnique({
    where: { videoId_language: { videoId: video.id, language } },
  });
  if (!row) throw new NotFoundError();
  return open(
    `videos/${video.id}/subtitles/${language}.vtt`,
    "text/vtt; charset=utf-8",
    false,
  );
}
