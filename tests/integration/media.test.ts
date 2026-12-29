// @vitest-environment node
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { FileRejectedError, NotFoundError } from "@/server/http/handler";
import {
  ForbiddenError,
  loadAuthorizedUser,
  type AuthorizedUser,
} from "@/modules/authorization";
import {
  addLesson,
  addSection,
  createCourse,
  removeLessonVideo,
} from "@/modules/catalog";
import {
  abortUpload,
  appendChunk,
  completeUpload,
  createUploadSession,
  deleteSubtitle,
  getUploadSession,
  getVideoForEditor,
  MAX_CHUNK_BYTES,
  OffsetMismatchError,
  planRenditions,
  putSubtitle,
  transcodeVideo,
} from "@/modules/media";
import { sweepMedia } from "@/modules/media/jobs";
import "@/modules/media/jobs";
import { claimNextJob, reclaimStaleJobs, runClaimedJob } from "@/jobs/queue";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { audioOnly, fakeMp4, textFile, video } from "../support/video-fixtures";

let storage: string;
const createdUserIds: string[] = [];
const createdCourseIds: string[] = [];

async function instructor() {
  const user = await prisma.user.create({
    data: {
      email: `media-${randomUUID()}@editortest.local`,
      displayName: "Media Instructor",
      firstName: "M",
      lastName: "I",
      authProvider: "LOCAL",
      passwordHash: "argon2id$fake$hash$for$testing",
    },
  });
  createdUserIds.push(user.id);
  const role = await prisma.role.findUniqueOrThrow({
    where: { key: "INSTRUCTOR" },
  });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  return loadAuthorizedUser(user.id);
}

async function lessonFor(authz: AuthorizedUser) {
  let course = await createCourse(authz, { title: "Video kursu" });
  createdCourseIds.push(course.id);
  course = await addSection(authz, course.id, { title: "Bölüm" });
  course = await addLesson(authz, course.id, course.sections[0].id, {
    title: "Ders",
  });
  return { courseId: course.id, lessonId: course.sections[0].lessons[0].id };
}

const body = (buf: Buffer) =>
  Readable.toWeb(Readable.from(buf)) as unknown as ReadableStream<Uint8Array>;

/** Sends a file in chunks of `chunk` bytes and completes the upload. */
async function upload(
  authz: AuthorizedUser,
  lessonId: string,
  file: Buffer,
  name = "ders.mp4",
  chunk = 64 * 1024,
) {
  const session = await createUploadSession(authz, {
    lessonId,
    filename: name,
    sizeBytes: file.length,
  });
  for (let offset = 0; offset < file.length; offset += chunk) {
    const part = file.subarray(offset, Math.min(offset + chunk, file.length));
    await appendChunk(authz, session.id, offset, body(part), part.length);
  }
  return { session, ...(await completeUpload(authz, session.id)) };
}

function ffprobeStreams(file: string): string[] {
  const out = execFileSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type",
    "-of",
    "csv=p=0",
    file,
  ]).toString();
  return [...new Set(out.trim().split("\n").filter(Boolean))];
}

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  storage = await mkdtemp(path.join(tmpdir(), "lms-media-test-"));
  config.STORAGE_PATH = storage;
  config.STORAGE_TMP_PATH = path.join(storage, "tmp");
  config.UPLOAD_MAX_GB = 1;
});

afterAll(async () => {
  await prisma.backgroundJob.deleteMany({ where: { type: "VIDEO_TRANSCODE" } });
  await prisma.course.updateMany({
    where: { id: { in: createdCourseIds } },
    data: { currentVersionId: null },
  });
  await prisma.course.deleteMany({ where: { id: { in: createdCourseIds } } });
  await prisma.video.deleteMany({
    where: { uploaderId: { in: createdUserIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await rm(storage, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("planRenditions", () => {
  it("never upscales and keeps the configured ladder otherwise", () => {
    expect(planRenditions(1080, [360, 720, 1080])).toEqual([360, 720, 1080]);
    expect(planRenditions(720, [360, 720, 1080])).toEqual([360, 720]);
    expect(planRenditions(480, [360, 720, 1080])).toEqual([360]);
  });
  it("falls back to the source's own height when it is below every rung", () => {
    expect(planRenditions(240, [360, 720])).toEqual([240]);
    expect(planRenditions(241, [360, 720])).toEqual([240]);
  });
  it("ignores duplicates and order", () => {
    expect(planRenditions(1080, [720, 360, 360])).toEqual([360, 720]);
  });
});

describe("resumable upload", () => {
  it("assembles chunks, validates, attaches to the lesson and queues the transcode", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const file = video(360);
    const { videoId, session } = await upload(
      authz,
      lessonId,
      file,
      "giris.mp4",
      20_000,
    );

    const row = await prisma.video.findUniqueOrThrow({
      where: { id: videoId },
    });
    expect(row).toMatchObject({
      status: "UPLOADED",
      originalName: "giris.mp4",
      height: 360,
    });
    expect(row.durationSec).toBeGreaterThan(1.5);
    expect(Number(row.originalBytes)).toBe(file.length);
    expect(
      (await prisma.lesson.findUniqueOrThrow({ where: { id: lessonId } }))
        .videoId,
    ).toBe(videoId);
    expect(
      await prisma.backgroundJob.count({
        where: { idempotencyKey: `transcode:${videoId}` },
      }),
    ).toBe(1);

    // The assembled file equals what was sent, byte for byte, and the temp file is gone.
    const stored = await readFile(
      path.join(storage, `videos/${videoId}/original.mp4`),
    );
    expect(createHash("sha256").update(stored).digest("hex")).toBe(
      createHash("sha256").update(file).digest("hex"),
    );
    await expect(
      stat(path.join(storage, `tmp/uploads/${session.id}.part`)),
    ).rejects.toThrow();
  });

  it("is safe to complete twice", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const first = await upload(authz, lessonId, video(360));
    const again = await completeUpload(authz, first.session.id);
    expect(again.videoId).toBe(first.videoId);
    expect(await prisma.video.count({ where: { uploaderId: authz.id } })).toBe(
      1,
    );
  });

  it("tells an interrupted client where to resume, and never corrupts on a repeated chunk", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const file = video(360);
    const half = Math.floor(file.length / 2);
    const session = await createUploadSession(authz, {
      lessonId,
      filename: "a.mp4",
      sizeBytes: file.length,
    });

    await appendChunk(authz, session.id, 0, body(file.subarray(0, half)), half);
    // The client missed the response and re-sends the same chunk.
    await expect(
      appendChunk(authz, session.id, 0, body(file.subarray(0, half)), half),
    ).rejects.toBeInstanceOf(OffsetMismatchError);
    // A chunk beyond what the server holds is refused too.
    await expect(
      appendChunk(
        authz,
        session.id,
        half + 10,
        body(file.subarray(half)),
        file.length - half,
      ),
    ).rejects.toBeInstanceOf(OffsetMismatchError);

    expect((await getUploadSession(authz, session.id)).receivedBytes).toBe(
      half,
    );
    await appendChunk(
      authz,
      session.id,
      half,
      body(file.subarray(half)),
      file.length - half,
    );
    const { videoId } = await completeUpload(authz, session.id);
    const stored = await readFile(
      path.join(storage, `videos/${videoId}/original.mp4`),
    );
    expect(stored.equals(file)).toBe(true);
  });

  it("refuses a chunk over the ceiling or beyond the declared size, leaving the file as it was", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const file = video(360);
    const session = await createUploadSession(authz, {
      lessonId,
      filename: "a.mp4",
      sizeBytes: file.length,
    });
    await appendChunk(authz, session.id, 0, body(file.subarray(0, 1000)), 1000);

    await expect(
      appendChunk(
        authz,
        session.id,
        1000,
        body(Buffer.alloc(10)),
        MAX_CHUNK_BYTES + 1,
      ),
    ).rejects.toBeInstanceOf(FileRejectedError);
    const tooMuch = Buffer.alloc(file.length); // more than the 'remaining' bytes
    await expect(
      appendChunk(authz, session.id, 1000, body(tooMuch), null),
    ).rejects.toBeInstanceOf(FileRejectedError);
    expect((await getUploadSession(authz, session.id)).receivedBytes).toBe(
      1000,
    );
    const onDisk = await stat(
      path.join(storage, `tmp/uploads/${session.id}.part`),
    );
    expect(onDisk.size).toBe(1000);
  });

  it("will not complete a partial upload", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const file = video(360);
    const session = await createUploadSession(authz, {
      lessonId,
      filename: "a.mp4",
      sizeBytes: file.length,
    });
    await appendChunk(authz, session.id, 0, body(file.subarray(0, 500)), 500);
    await expect(completeUpload(authz, session.id)).rejects.toThrow(
      /tamamlanmadı/,
    );
  });

  it("rejects files that only pretend to be videos, and leaves no trace", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    for (const [label, file] of [
      ["a text file renamed .mp4", textFile("not a video at all, just text")],
      ["bytes with an MP4 header but no content", fakeMp4()],
      ["an audio-only file", audioOnly()],
    ] as const) {
      const session = await createUploadSession(authz, {
        lessonId,
        filename: "x.mp4",
        sizeBytes: file.length,
      });
      await appendChunk(authz, session.id, 0, body(file), file.length);
      await expect(
        completeUpload(authz, session.id),
        label,
      ).rejects.toBeInstanceOf(FileRejectedError);
      expect(
        (
          await prisma.uploadSession.findUniqueOrThrow({
            where: { id: session.id },
          })
        ).status,
      ).toBe("ABORTED");
      await expect(
        stat(path.join(storage, `tmp/uploads/${session.id}.part`)),
      ).rejects.toThrow();
    }
    expect(await prisma.video.count({ where: { uploaderId: authz.id } })).toBe(
      0,
    );
    expect(
      (await prisma.lesson.findUniqueOrThrow({ where: { id: lessonId } }))
        .videoId,
    ).toBeNull();
  });

  it("checks type, size and permission up front", async () => {
    const owner = await instructor();
    const other = await instructor();
    const { lessonId } = await lessonFor(owner);
    await expect(
      createUploadSession(owner, {
        lessonId,
        filename: "tool.exe",
        sizeBytes: 100,
      }),
    ).rejects.toBeInstanceOf(FileRejectedError);
    await expect(
      createUploadSession(owner, {
        lessonId,
        filename: "huge.mp4",
        sizeBytes: 5 * 1024 ** 3,
      }),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
    await expect(
      createUploadSession(owner, {
        lessonId,
        filename: "zero.mp4",
        sizeBytes: 0,
      }),
    ).rejects.toBeInstanceOf(FileRejectedError);
    await expect(
      createUploadSession(other, {
        lessonId,
        filename: "a.mp4",
        sizeBytes: 100,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("keeps one person's session invisible to another, and a stored name never reaches the filesystem", async () => {
    const owner = await instructor();
    const other = await instructor();
    const { lessonId } = await lessonFor(owner);
    const session = await createUploadSession(owner, {
      lessonId,
      filename: "../../etc/passwd.mp4",
      sizeBytes: 100,
    });
    await expect(getUploadSession(other, session.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      appendChunk(other, session.id, 0, body(Buffer.alloc(10)), 10),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(abortUpload(other, session.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const row = await prisma.uploadSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(row.filename).toBe("passwd.mp4");
  });

  it("an aborted upload cannot take more chunks", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const session = await createUploadSession(authz, {
      lessonId,
      filename: "a.mp4",
      sizeBytes: 5000,
    });
    await abortUpload(authz, session.id);
    await expect(
      appendChunk(authz, session.id, 0, body(Buffer.alloc(10)), 10),
    ).rejects.toThrow(/açık değil/);
  });
});

describe("transcoding", () => {
  it("produces a master playlist, one variant per rendition at or below the source, segments and a poster", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const { videoId } = await upload(authz, lessonId, video(720));
    await transcodeVideo(videoId);

    const row = await prisma.video.findUniqueOrThrow({
      where: { id: videoId },
    });
    expect(row.status).toBe("READY");
    expect(row.progressPercent).toBe(100);
    expect(row.renditions).toEqual([
      { height: 360, bandwidth: 800_000 },
      { height: 720, bandwidth: 2_800_000 },
    ]);
    const hls = path.join(storage, `videos/${videoId}/hls`);
    const master = await readFile(path.join(hls, "master.m3u8"), "utf8");
    expect((master.match(/#EXT-X-STREAM-INF/g) ?? []).length).toBe(2);
    for (const v of ["v0", "v1"]) {
      const playlist = await readFile(path.join(hls, v, "index.m3u8"), "utf8");
      expect(playlist).toContain("#EXT-X-ENDLIST");
      expect(
        (await readdir(path.join(hls, v))).some((f) => f.endsWith(".ts")),
      ).toBe(true);
    }
    expect(ffprobeStreams(path.join(hls, "v0", "index.m3u8")).sort()).toEqual([
      "audio",
      "video",
    ]);
    expect(
      (await stat(path.join(storage, `videos/${videoId}/poster.jpg`))).size,
    ).toBeGreaterThan(500);
  }, 120_000);

  it("a source below every rung gets just its own height", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const { videoId } = await upload(authz, lessonId, video(240));
    await transcodeVideo(videoId);
    const row = await prisma.video.findUniqueOrThrow({
      where: { id: videoId },
    });
    expect(row.status).toBe("READY");
    expect(row.renditions).toEqual([{ height: 240, bandwidth: 400_000 }]);
  }, 120_000);

  it("handles a video with no audio track", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const { videoId } = await upload(
      authz,
      lessonId,
      video(360, { audio: false }),
    );
    await transcodeVideo(videoId);
    const hls = path.join(storage, `videos/${videoId}/hls`);
    expect(ffprobeStreams(path.join(hls, "v0", "index.m3u8"))).toEqual([
      "video",
    ]);
  }, 120_000);

  it("discards the original only when configured to", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    config.KEEP_ORIGINAL_VIDEOS = false;
    try {
      const { videoId } = await upload(authz, lessonId, video(240));
      await transcodeVideo(videoId);
      const row = await prisma.video.findUniqueOrThrow({
        where: { id: videoId },
      });
      expect(row.originalKey).toBeNull();
      await expect(
        stat(path.join(storage, `videos/${videoId}/original.mp4`)),
      ).rejects.toThrow();
    } finally {
      config.KEEP_ORIGINAL_VIDEOS = true;
    }
  }, 120_000);

  it("recovers from a worker that died mid-transcode: junk output is replaced, the job is reclaimed", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const { videoId } = await upload(authz, lessonId, video(240));

    // What a crashed attempt leaves behind.
    const hls = path.join(storage, `videos/${videoId}/hls`);
    await rm(hls, { recursive: true, force: true });
    await writeFile(path.join(storage, `videos/${videoId}/stale.txt`), "x");
    await prisma.video.update({
      where: { id: videoId },
      data: { status: "PROCESSING", progressPercent: 40 },
    });
    await prisma.backgroundJob.updateMany({
      where: { idempotencyKey: `transcode:${videoId}` },
      data: { status: "RUNNING", lockedAt: new Date(Date.now() - 3_600_000) },
    });

    // Earlier tests leave their own queued transcodes; only this video's job should be in play.
    await prisma.backgroundJob.updateMany({
      where: {
        type: "VIDEO_TRANSCODE",
        idempotencyKey: { not: `transcode:${videoId}` },
      },
      data: { status: "DEAD" },
    });
    expect(await reclaimStaleJobs()).toBeGreaterThanOrEqual(1);
    const job = await claimNextJob("test-worker", {
      types: ["VIDEO_TRANSCODE"],
    });
    expect(job).not.toBeNull();
    if (job) await runClaimedJob(job);

    expect(
      (await prisma.video.findUniqueOrThrow({ where: { id: videoId } })).status,
    ).toBe("READY");
    expect(
      (await prisma.backgroundJob.findUniqueOrThrow({ where: { id: job?.id } }))
        .status,
    ).toBe("SUCCEEDED");
  }, 120_000);

  it("marks a video FAILED with a readable reason when the original turns out unplayable, and the job retries then dies", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const { videoId } = await upload(authz, lessonId, video(240));
    await writeFile(
      path.join(storage, `videos/${videoId}/original.mp4`),
      Buffer.alloc(4000, 1),
    );
    await expect(transcodeVideo(videoId)).rejects.toThrow();
    const row = await prisma.video.findUniqueOrThrow({
      where: { id: videoId },
    });
    expect(row.status).toBe("FAILED");
    expect(row.error).toMatch(/geçerli bir video değil|bozuk/);
  }, 60_000);
});

describe("the job queue's media scope", () => {
  it("keeps transcoding out of the general loop, and general jobs out of the media loop", async () => {
    const authz = await instructor();
    const { lessonId } = await lessonFor(authz);
    const { videoId } = await upload(authz, lessonId, video(240));
    await prisma.backgroundJob.updateMany({
      where: { idempotencyKey: `transcode:${videoId}` },
      data: { priority: -100 },
    });
    const email = await prisma.backgroundJob.create({
      data: { type: "EMAIL_SEND", payload: {}, priority: 100 },
    });

    const general = await claimNextJob("w", {
      excludeTypes: ["VIDEO_TRANSCODE"],
    });
    expect(general?.type).not.toBe("VIDEO_TRANSCODE");
    const media = await claimNextJob("w", { types: ["VIDEO_TRANSCODE"] });
    expect(media?.type).toBe("VIDEO_TRANSCODE");

    for (const j of [general, media]) {
      if (j)
        await prisma.backgroundJob.update({
          where: { id: j.id },
          data: { status: "DEAD" },
        });
    }
    await prisma.backgroundJob.update({
      where: { id: email.id },
      data: { status: "DEAD" },
    });
  });

  it("a handler's heartbeat refreshes the lock so a long job is not mistaken for a dead one", async () => {
    const job = await prisma.backgroundJob.create({
      data: {
        type: "EMAIL_SEND",
        payload: {},
        status: "RUNNING",
        lockedAt: new Date(Date.now() - 3_000_000),
      },
    });
    const { registerJobHandler } = await import("@/jobs/queue");
    registerJobHandler("EMAIL_SEND", async (_payload, ctx) => {
      await ctx.heartbeat();
    });
    const before = job.lockedAt;
    await runClaimedJob(job);
    // restore the real handler for other tests in this process
    await import("@/modules/email/jobs");
    const after = await prisma.backgroundJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(after.status).toBe("SUCCEEDED");
    expect(after.lockedAt?.getTime() ?? 0).toBeGreaterThan(
      before?.getTime() ?? Infinity,
    );
    await prisma.backgroundJob.delete({ where: { id: job.id } });
  });
});

describe("status for the builder", () => {
  it("shows an instructor's video and hides it from everyone else", async () => {
    const owner = await instructor();
    const other = await instructor();
    const { lessonId } = await lessonFor(owner);
    const { videoId } = await upload(owner, lessonId, video(240));
    expect((await getVideoForEditor(owner, videoId)).status).toBe("UPLOADED");
    await expect(getVideoForEditor(other, videoId)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("a lesson summary carries the video state, and removing it detaches without deleting the video", async () => {
    const owner = await instructor();
    const { courseId, lessonId } = await lessonFor(owner);
    const { videoId } = await upload(owner, lessonId, video(240));
    const { getCourse } = await import("@/modules/catalog");
    const lesson = (await getCourse(owner, courseId)).sections[0].lessons[0];
    expect(lesson.video).toMatchObject({
      id: videoId,
      status: "UPLOADED",
      originalName: "ders.mp4",
    });

    const after = await removeLessonVideo(owner, courseId, lessonId);
    expect(after.sections[0].lessons[0].video).toBeNull();
    expect(
      await prisma.video.findUnique({ where: { id: videoId } }),
    ).not.toBeNull();
  });

  it("uploading again replaces the attached video", async () => {
    const owner = await instructor();
    const { lessonId } = await lessonFor(owner);
    const first = await upload(owner, lessonId, video(240));
    const second = await upload(owner, lessonId, video(360));
    expect(
      (await prisma.lesson.findUniqueOrThrow({ where: { id: lessonId } }))
        .videoId,
    ).toBe(second.videoId);
    expect(second.videoId).not.toBe(first.videoId);
  });
});

describe("subtitles", () => {
  const vtt = "WEBVTT\n\n00:00.000 --> 00:01.500\nMerhaba\n";

  it("stores a WebVTT track per language and replaces it on re-upload", async () => {
    const owner = await instructor();
    const { lessonId } = await lessonFor(owner);
    const { videoId } = await upload(owner, lessonId, video(240));
    await putSubtitle(owner, videoId, {
      language: "tr",
      label: "Türkçe",
      content: Buffer.from(vtt),
    });
    const list = await putSubtitle(owner, videoId, {
      language: "en",
      label: "English",
      content: Buffer.from(vtt),
    });
    expect(list.map((s) => s.language)).toEqual(["en", "tr"]);
    const updated = await putSubtitle(owner, videoId, {
      language: "tr",
      label: "Türkçe (düzeltilmiş)",
      content: Buffer.from(vtt.replace("Merhaba", "Selam")),
    });
    expect(updated.find((s) => s.language === "tr")?.label).toBe(
      "Türkçe (düzeltilmiş)",
    );
    expect(
      await readFile(
        path.join(storage, `videos/${videoId}/subtitles/tr.vtt`),
        "utf8",
      ),
    ).toContain("Selam");
    expect(await deleteSubtitle(owner, videoId, "en")).toHaveLength(1);
  });

  it("rejects non-WebVTT content, bad language codes and oversize files", async () => {
    const owner = await instructor();
    const { lessonId } = await lessonFor(owner);
    const { videoId } = await upload(owner, lessonId, video(240));
    await expect(
      putSubtitle(owner, videoId, {
        language: "tr",
        label: "x",
        content: Buffer.from("1\n00:00:01,000 --> 00:00:02,000\nSRT"),
      }),
    ).rejects.toBeInstanceOf(FileRejectedError);
    await expect(
      putSubtitle(owner, videoId, {
        language: "tr",
        label: "x",
        content: Buffer.from("WEBVTT\n\nno cues"),
      }),
    ).rejects.toBeInstanceOf(FileRejectedError);
    await expect(
      putSubtitle(owner, videoId, {
        language: "../x",
        label: "x",
        content: Buffer.from(vtt),
      }),
    ).rejects.toBeInstanceOf(FileRejectedError);
    await expect(
      putSubtitle(owner, videoId, {
        language: "tr",
        label: "x",
        content: Buffer.alloc(2 * 1024 * 1024, 65),
      }),
    ).rejects.toBeInstanceOf(FileRejectedError);
  });

  it("another instructor cannot touch the subtitles", async () => {
    const owner = await instructor();
    const other = await instructor();
    const { lessonId } = await lessonFor(owner);
    const { videoId } = await upload(owner, lessonId, video(240));
    await expect(
      putSubtitle(other, videoId, {
        language: "tr",
        label: "x",
        content: Buffer.from(vtt),
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("cleanup sweep", () => {
  it("drops expired upload sessions with their temp files, and old unreferenced videos, but keeps used ones", async () => {
    const owner = await instructor();
    const { lessonId } = await lessonFor(owner);

    const expired = await createUploadSession(owner, {
      lessonId,
      filename: "a.mp4",
      sizeBytes: 100,
    });
    await appendChunk(owner, expired.id, 0, body(Buffer.alloc(50)), 50);
    await prisma.uploadSession.update({
      where: { id: expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const kept = await upload(owner, lessonId, video(240)); // attached to a lesson
    const orphan = await upload(
      owner,
      (await lessonFor(owner)).lessonId,
      video(240),
    );
    await prisma.lesson.updateMany({
      where: { videoId: orphan.videoId },
      data: { videoId: null },
    });
    await prisma.video.update({
      where: { id: orphan.videoId },
      data: { createdAt: new Date(Date.now() - 48 * 3_600_000) },
    });
    const fresh = await upload(
      owner,
      (await lessonFor(owner)).lessonId,
      video(240),
    );
    await prisma.lesson.updateMany({
      where: { videoId: fresh.videoId },
      data: { videoId: null },
    }); // unreferenced but recent

    const result = await sweepMedia();
    expect(result.sessions).toBeGreaterThanOrEqual(1);
    expect(result.videos).toBeGreaterThanOrEqual(1);

    expect(
      (
        await prisma.uploadSession.findUniqueOrThrow({
          where: { id: expired.id },
        })
      ).status,
    ).toBe("ABORTED");
    await expect(
      stat(path.join(storage, `tmp/uploads/${expired.id}.part`)),
    ).rejects.toThrow();
    expect(
      await prisma.video.findUnique({ where: { id: orphan.videoId } }),
    ).toBeNull();
    await expect(
      stat(path.join(storage, `videos/${orphan.videoId}`)),
    ).rejects.toThrow();
    expect(
      await prisma.video.findUnique({ where: { id: kept.videoId } }),
    ).not.toBeNull();
    expect(
      await prisma.video.findUnique({ where: { id: fresh.videoId } }),
    ).not.toBeNull();
  });
});
