// @vitest-environment node
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { NotFoundError } from "@/server/http/handler";
import {
  loadAuthorizedUser,
  type AuthorizedUser,
} from "@/modules/authorization";
import { addLesson, addSection, createCourse } from "@/modules/catalog";
import {
  appendChunk,
  completeUpload,
  createUploadSession,
  openHlsFile,
  openPoster,
  openSubtitle,
  putSubtitle,
  transcodeVideo,
} from "@/modules/media";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { video } from "../support/video-fixtures";

let storage: string;
let owner: AuthorizedUser;
let coInstructor: AuthorizedUser;
let stranger: AuthorizedUser;
let participant: AuthorizedUser;
let admin: AuthorizedUser;
let courseId: string;
let videoId: string;
const userIds: string[] = [];

async function person(role: string | null) {
  const user = await prisma.user.create({
    data: {
      email: `delivery-${randomUUID()}@editortest.local`,
      displayName: "Delivery Test",
      firstName: "D",
      lastName: "T",
      authProvider: "LOCAL",
      passwordHash: "argon2id$fake$hash$for$testing",
    },
  });
  userIds.push(user.id);
  if (role) {
    const r = await prisma.role.findUniqueOrThrow({ where: { key: role } });
    await prisma.userRole.create({ data: { userId: user.id, roleId: r.id } });
  }
  return loadAuthorizedUser(user.id);
}

const body = (buf: Buffer) =>
  Readable.toWeb(Readable.from(buf)) as unknown as ReadableStream<Uint8Array>;

async function drain(stream: Readable): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of stream) parts.push(Buffer.from(c));
  return Buffer.concat(parts);
}

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  storage = await mkdtemp(path.join(tmpdir(), "lms-delivery-test-"));
  config.STORAGE_PATH = storage;
  config.STORAGE_TMP_PATH = path.join(storage, "tmp");

  owner = await person("INSTRUCTOR");
  coInstructor = await person("INSTRUCTOR");
  stranger = await person("INSTRUCTOR");
  participant = await person("PARTICIPANT");
  admin = await person("ADMIN");

  let course = await createCourse(owner, { title: "Teslim kursu" });
  courseId = course.id;
  course = await addSection(owner, course.id, { title: "B" });
  course = await addLesson(owner, course.id, course.sections[0].id, {
    title: "D",
  });
  await prisma.courseInstructor.create({
    data: { courseId, userId: coInstructor.id },
  });

  const file = video(360);
  const session = await createUploadSession(owner, {
    lessonId: course.sections[0].lessons[0].id,
    filename: "a.mp4",
    sizeBytes: file.length,
  });
  await appendChunk(owner, session.id, 0, body(file), file.length);
  videoId = (await completeUpload(owner, session.id)).videoId;
  await transcodeVideo(videoId);
  await putSubtitle(owner, videoId, {
    language: "tr",
    label: "Türkçe",
    content: Buffer.from("WEBVTT\n\n00:00.000 --> 00:01.000\nMerhaba\n"),
  });
}, 120_000);

afterAll(async () => {
  await prisma.backgroundJob.deleteMany({ where: { type: "VIDEO_TRANSCODE" } });
  await prisma.course.updateMany({
    where: { id: courseId },
    data: { currentVersionId: null },
  });
  await prisma.course.deleteMany({ where: { id: courseId } });
  await prisma.video.deleteMany({ where: { uploaderId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await rm(storage, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("who can fetch a video's files", () => {
  it("serves the playlist, a segment, the poster and a subtitle to the owner", async () => {
    const master = await openHlsFile(owner, videoId, "master.m3u8");
    expect(master.contentType).toBe("application/vnd.apple.mpegurl");
    expect((await drain(master.stream)).toString()).toContain(
      "#EXT-X-STREAM-INF",
    );

    const variant = await openHlsFile(owner, videoId, "v0/index.m3u8");
    expect((await drain(variant.stream)).toString()).toContain("seg_00000.ts");

    const segment = await openHlsFile(owner, videoId, "v0/seg_00000.ts");
    expect(segment.contentType).toBe("video/mp2t");
    expect(segment.immutable).toBe(true);
    expect((await drain(segment.stream)).length).toBe(segment.size);

    expect((await openPoster(owner, videoId)).contentType).toBe("image/jpeg");
    const sub = await openSubtitle(owner, videoId, "tr");
    expect((await drain(sub.stream)).toString()).toContain("Merhaba");
  });

  it("serves a co-instructor and an admin", async () => {
    await expect(
      openHlsFile(coInstructor, videoId, "master.m3u8"),
    ).resolves.toBeDefined();
    await expect(
      openHlsFile(admin, videoId, "master.m3u8"),
    ).resolves.toBeDefined();
  });

  it("answers 404 — not 403 — to an unrelated instructor and to a participant, for every kind of file", async () => {
    for (const who of [stranger, participant]) {
      await expect(
        openHlsFile(who, videoId, "master.m3u8"),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(
        openHlsFile(who, videoId, "v0/seg_00000.ts"),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(openPoster(who, videoId)).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(openSubtitle(who, videoId, "tr")).rejects.toBeInstanceOf(
        NotFoundError,
      );
    }
  });

  it("refuses names the transcoder never produces, including traversal", async () => {
    for (const bad of [
      "../original.mp4",
      "v0/../../original.mp4",
      "..%2foriginal.mp4",
      "v0/seg_0.ts",
      "v0/index.m3u8/../../x",
      "/etc/passwd",
      "master.m3u8\0.ts",
      "",
    ]) {
      await expect(
        openHlsFile(owner, videoId, bad),
        bad,
      ).rejects.toBeInstanceOf(NotFoundError);
    }
    await expect(openSubtitle(owner, videoId, "../tr")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(openSubtitle(owner, videoId, "en")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("serves nothing until the video is READY", async () => {
    await prisma.video.update({
      where: { id: videoId },
      data: { status: "PROCESSING" },
    });
    try {
      await expect(
        openHlsFile(owner, videoId, "master.m3u8"),
      ).rejects.toBeInstanceOf(NotFoundError);
    } finally {
      await prisma.video.update({
        where: { id: videoId },
        data: { status: "READY" },
      });
    }
  });

  it("an unknown video id is a plain 404", async () => {
    await expect(
      openHlsFile(owner, randomUUID(), "master.m3u8"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
