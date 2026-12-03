/**
 * Publishes a course whose one lesson has a real, transcoded 20-second video;
 * prints its id. Usage: tsx seed-playable-course.ts <title>
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { prisma } from "@/server/db";
import { loadAuthorizedUser } from "@/modules/authorization";
import {
  addLesson,
  addSection,
  createCourse,
  getCourse,
  transitionVersion,
} from "@/modules/catalog";
import { saveQuiz } from "@/modules/assessments";
import {
  appendChunk,
  completeUpload,
  createUploadSession,
  transcodeVideo,
} from "@/modules/media";

(async () => {
  const teacher = await prisma.user.findUniqueOrThrow({
    where: { email: "jane.manager@example.local" },
  });
  const authz = await loadAuthorizedUser(teacher.id);
  const file = path.join(
    mkdtempSync(path.join(tmpdir(), "e2e-play-")),
    "d.mp4",
  );
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=15:duration=20",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=20",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    file,
  ]);
  const bytes = readFileSync(file);

  let course = await createCourse(authz, { title: process.argv[2] });
  course = await addSection(authz, course.id, { title: "Bölüm 1" });
  course = await addLesson(authz, course.id, course.sections[0].id, {
    title: "Tek ders",
  });
  const session = await createUploadSession(authz, {
    lessonId: course.sections[0].lessons[0].id,
    filename: "d.mp4",
    sizeBytes: bytes.length,
  });
  await appendChunk(
    authz,
    session.id,
    0,
    Readable.toWeb(
      Readable.from(bytes),
    ) as unknown as ReadableStream<Uint8Array>,
    bytes.length,
  );
  const { videoId } = await completeUpload(authz, session.id);
  await transcodeVideo(videoId);
  await saveQuiz(authz, course.id, course.sections[0].id, {
    passRate: 50,
    shuffleQuestions: false,
    shuffleChoices: false,
    questions: [
      {
        kind: "SINGLE",
        text: "Hangisi doğru?",
        choices: [
          { text: "Doğru şık", isCorrect: true },
          { text: "Yanlış şık", isCorrect: false },
        ],
      },
    ],
  });
  course = await getCourse(authz, course.id);
  await transitionVersion(authz, course.id, {
    action: "PUBLISH",
    versionId: course.version.id,
  });
  console.log(`COURSE_ID=${course.id}`);
  await prisma.$disconnect();
})();
