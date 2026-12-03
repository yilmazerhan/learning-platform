/** WebVTT subtitle tracks per video and language. Stored as plain text; served as text/vtt. */
import { Readable } from "node:stream";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import {
  ConflictError,
  FileRejectedError,
  NotFoundError,
} from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import type { AuthorizedUser } from "@/modules/authorization";
import { assert } from "@/modules/authorization";
import {
  coursesUsingVideo,
  lockCourse,
  videoUsedByLockedVersion,
} from "@/modules/catalog";
import { getFileStorage } from "@/modules/files";

type Tx = Prisma.TransactionClient;

export const MAX_SUBTITLE_BYTES = 1024 * 1024;
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

export interface SubtitleDto {
  id: string;
  language: string;
  label: string;
}

/**
 * Edit rights on a course that uses the video, and no locked version using it. Runs inside the
 * caller's transaction and takes the lock of every course involved (in id order, so two callers
 * cannot deadlock): a transition that would lock a version waits for the write, or this refuses.
 */
async function authorizeVideoEdit(
  tx: Tx,
  authz: AuthorizedUser,
  videoId: string,
) {
  const courses = await coursesUsingVideo(videoId, tx);
  if (courses.length === 0) throw new NotFoundError();
  // Editing a video's subtitles needs edit rights on at least one course that uses it.
  const allowed = courses.some((c) => {
    try {
      assert(authz, "COURSE_EDIT", {
        kind: "course",
        ownerId: c.ownerId,
        instructorIds: c.instructorIds,
      });
      return true;
    } catch {
      return false;
    }
  });
  if (!allowed) throw new NotFoundError();
  const ids = [...new Set(courses.map((c) => c.courseId))].sort();
  for (const courseId of ids) await lockCourse(tx, courseId);
  // A lesson may have taken the video between the first look and the locks.
  const again = await coursesUsingVideo(videoId, tx);
  if (again.some((c) => !ids.includes(c.courseId))) {
    throw new ConflictError(
      "Video başka bir derse bağlandı; işlemi yeniden deneyin.",
    );
  }
  // The track is shared by every version that uses the video; once one of them is
  // beyond editing, a change here would alter reviewed or published content.
  if (await videoUsedByLockedVersion(videoId, tx)) {
    throw new ConflictError(
      "Bu video gözden geçirilmiş veya yayımlanmış bir sürümde kullanılıyor; altyazısı değiştirilemez. Yeni bir video yükleyin.",
    );
  }
}

/** A WebVTT file starts with "WEBVTT" (optionally after a BOM); anything else is not one. */
export function validateWebVtt(text: string): void {
  const body = text.replace(/^﻿/, "");
  if (!/^WEBVTT(\s|$)/.test(body)) {
    throw new FileRejectedError(
      "Dosya geçerli bir WebVTT altyazısı değil ('WEBVTT' ile başlamalı).",
      "FILE_TYPE_REJECTED",
    );
  }
  if (!/-->/.test(body)) {
    throw new FileRejectedError(
      "Altyazıda hiç zaman aralığı yok.",
      "FILE_TYPE_REJECTED",
    );
  }
}

export async function listSubtitles(videoId: string): Promise<SubtitleDto[]> {
  const rows = await prisma.subtitle.findMany({
    where: { videoId },
    orderBy: { language: "asc" },
  });
  return rows.map(({ id, language, label }) => ({ id, language, label }));
}

export async function putSubtitle(
  authz: AuthorizedUser,
  videoId: string,
  input: { language: string; label: string; content: Buffer },
): Promise<SubtitleDto[]> {
  await prisma.$transaction(async (tx) => {
    await authorizeVideoEdit(tx, authz, videoId);
    if (!LANGUAGE.test(input.language)) {
      throw new FileRejectedError(
        "Dil kodu geçersiz (örn. tr, en).",
        "UPLOAD_FAILED",
      );
    }
    if (input.content.length > MAX_SUBTITLE_BYTES) {
      throw new FileRejectedError(
        "Altyazı dosyası en fazla 1 MB olabilir.",
        "FILE_TOO_LARGE",
      );
    }
    const text = input.content.toString("utf8");
    validateWebVtt(text);

    const key = `videos/${videoId}/subtitles/${input.language}.vtt`;
    await getFileStorage().save({ key, data: Readable.from(input.content) });
    await tx.subtitle.upsert({
      where: { videoId_language: { videoId, language: input.language } },
      create: {
        videoId,
        language: input.language,
        label: input.label.slice(0, 60),
        key,
      },
      update: { label: input.label.slice(0, 60), key },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "SUBTITLE_SET",
        entityType: "Video",
        entityId: videoId,
        metadata: { language: input.language },
      },
      tx,
    );
  });
  return listSubtitles(videoId);
}

export async function deleteSubtitle(
  authz: AuthorizedUser,
  videoId: string,
  language: string,
): Promise<SubtitleDto[]> {
  const key = await prisma.$transaction(async (tx) => {
    await authorizeVideoEdit(tx, authz, videoId);
    const row = await tx.subtitle.findUnique({
      where: { videoId_language: { videoId, language } },
    });
    if (!row) throw new NotFoundError();
    await tx.subtitle.delete({ where: { id: row.id } });
    await writeAudit(
      {
        actorId: authz.id,
        action: "SUBTITLE_REMOVED",
        entityType: "Video",
        entityId: videoId,
        metadata: { language },
      },
      tx,
    );
    return row.key;
  });
  await getFileStorage()
    .delete(key)
    .catch(() => {});
  return listSubtitles(videoId);
}
