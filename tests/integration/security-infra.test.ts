// @vitest-environment node
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { GET as getReady } from "@/app/api/ready/route";
import { createSession, SESSION_COOKIE_NAME } from "@/modules/auth/session";
import {
  MediaInvalidError,
  probe,
  transcodeToHls,
} from "@/modules/media/ffmpeg";
import { verifyAuditChain, writeAudit } from "@/modules/audit";
import { enroll } from "@/modules/enrollment";
import { getLearning, recordWatch } from "@/modules/progress";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { cleanup, person, publishedCourse } from "../support/courses";

/**
 * Security assessment, infrastructure findings: L-8 (ffmpeg hardening),
 * L-9 (audit chain covers the actor), L-10 (/api/ready details),
 * L-11/L-14/C-12 (nginx, compose, install script) and L-13 (watch budget
 * per enrollment). The quiz part of L-13 is in quiz.test.ts, the CSV part
 * of L-7 in tests/unit/csv.test.ts.
 */

const root = path.resolve(__dirname, "../..");
const text = (rel: string) => readFile(path.join(root, rel), "utf8");

let work: string;
const roleIds: string[] = [];
const userIds: string[] = [];

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  work = await mkdtemp(path.join(tmpdir(), "security-infra-"));
});
afterAll(async () => {
  await rm(work, { recursive: true, force: true });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
  await cleanup();
  await prisma.$disconnect();
});

describe("L-8 ffmpeg hardening", () => {
  it("refuses a video wider than 8K before any transcoding", async () => {
    const file = path.join(work, "wide.mp4");
    execFileSync(
      "/usr/bin/ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=8192x64:d=1:r=5",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        file,
      ],
      { stdio: "ignore" },
    );
    await expect(probe(file)).rejects.toThrow(/8K/);
  });

  it("does not follow a playlist that points at another file or a URL", async () => {
    const secret = path.join(work, "secret.txt");
    await writeFile(secret, "top secret");
    const playlist = path.join(work, "evil.m3u8");
    await writeFile(
      playlist,
      `#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:1,\nfile://${secret}\n#EXTINF:1,\nhttp://127.0.0.1:9/x.ts\n#EXT-X-ENDLIST\n`,
    );
    await expect(probe(playlist)).rejects.toBeInstanceOf(MediaInvalidError);
  });

  it("kills a transcode that runs past the timeout", async () => {
    const slow = path.join(work, "slow-ffmpeg.sh");
    await writeFile(slow, "#!/bin/sh\nexec sleep 30\n");
    await chmod(slow, 0o755);
    const original = {
      path: config.FFMPEG_PATH,
      timeout: config.VIDEO_TRANSCODE_TIMEOUT_SEC,
    };
    config.FFMPEG_PATH = slow;
    config.VIDEO_TRANSCODE_TIMEOUT_SEC = 1;
    try {
      const started = Date.now();
      await expect(
        transcodeToHls({
          input: path.join(work, "in.mp4"),
          outDir: path.join(work, "out"),
          heights: [360],
          hasAudio: false,
          durationSec: 10,
          onProgress: () => {},
        }),
      ).rejects.toThrow(/zaman aşımı/);
      expect(Date.now() - started).toBeLessThan(10_000);
    } finally {
      config.FFMPEG_PATH = original.path;
      config.VIDEO_TRANSCODE_TIMEOUT_SEC = original.timeout;
    }
  });
});

describe("L-9 audit chain covers the actor", () => {
  it("hashes the actor id (kept as actorRef) and still verifies the chain", async () => {
    const p = await person("PARTICIPANT");
    const entityId = randomUUID();
    await writeAudit({
      actorId: p.user.id,
      action: "INFRA_TEST",
      entityType: "Test",
      entityId,
    });
    const row = await prisma.auditLog.findFirstOrThrow({ where: { entityId } });
    expect(row).toMatchObject({
      hashVersion: 2,
      actorRef: p.user.id,
      actorEmail: p.user.email,
    });
    expect((await verifyAuditChain()).ok).toBe(true);
  });
});

describe("L-10 /api/ready", () => {
  const request = (headers: Record<string, string> = {}) =>
    new NextRequest("http://localhost/api/ready", {
      headers: { "x-forwarded-for": "203.0.113.7", ...headers },
    });

  async function userWith(permission: string | null) {
    const user = await prisma.user.create({
      data: {
        email: `ready-${randomUUID()}@infratest.local`,
        displayName: "Ready Test",
        firstName: "Ready",
        lastName: "Test",
        authProvider: "LOCAL",
        passwordHash: "argon2id$fake$hash$for$testing",
      },
    });
    userIds.push(user.id);
    if (permission) {
      const role = await prisma.role.create({
        data: { key: `ready-${randomUUID()}`, name: "Ready test" },
      });
      roleIds.push(role.id);
      const perm = await prisma.permission.findUniqueOrThrow({
        where: { key: permission },
      });
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: perm.id },
      });
      await prisma.userRole.create({
        data: { userId: user.id, roleId: role.id },
      });
    }
    const { cookieValue } = await createSession({
      userId: user.id,
      authProvider: "LOCAL",
    });
    return `${SESSION_COOKIE_NAME}=${cookieValue}`;
  }

  it("gives an anonymous remote caller only the status", async () => {
    const body = await (await getReady(request())).json();
    expect(body).toEqual({ status: "ready" });
  });

  it("gives a signed-in user without a monitoring permission only the status", async () => {
    const cookie = await userWith(null);
    const body = await (await getReady(request({ cookie }))).json();
    expect(body).toEqual({ status: "ready" });
  });

  it("gives details to a signed-in user who may view jobs", async () => {
    const cookie = await userWith("JOB_VIEW");
    const body = await (await getReady(request({ cookie }))).json();
    expect(body.status).toBe("ready");
    expect(body.checks.database.status).toBe("healthy");
  });

  it("gives details to a caller on the loopback address", async () => {
    const body = await (
      await getReady(request({ "x-forwarded-for": "127.0.0.1" }))
    ).json();
    expect(body.checks.worker).toBeDefined();
  });

  it("does not let a caller claim to be loopback with a forged leading address", async () => {
    // nginx appends the real peer; with one trusted hop the LAST entry counts.
    const body = await (
      await getReady(request({ "x-forwarded-for": "127.0.0.1, 203.0.113.7" }))
    ).json();
    expect(body).toEqual({ status: "ready" });
  });
});

describe("L-11 / L-14 / C-12 deployment files", () => {
  it("nginx.conf hides the version, drops unknown hosts, caps the body and keeps the headers on static files", async () => {
    const conf = await text("nginx/nginx.conf");
    expect(conf).toMatch(/^server_tokens off;/m);
    expect(conf).toMatch(/listen 80 default_server;[\s\S]*?return 444;/);
    expect(conf).toMatch(
      /listen 443 ssl http2 default_server;[\s\S]*?return 444;/,
    );
    expect(conf).toMatch(/client_max_body_size 32m;/);
    const staticBlock = /location \/_next\/static\/ \{[\s\S]*?\n    \}/.exec(
      conf,
    )?.[0];
    expect(staticBlock).toContain("add_header Strict-Transport-Security");
    expect(staticBlock).toContain(
      'add_header X-Content-Type-Options    "nosniff" always',
    );
  });

  it("the install script's nginx block does the same and its certificate has no loopback SAN", async () => {
    const script = await text("scripts/install-ubuntu.sh");
    expect(script).toContain("server_tokens off;");
    // An unknown Host (the bare IP) goes to the configured name: a fixed target, never the request's own Host.
    expect(script).toMatch(
      /listen 443 ssl default_server;[\s\S]*?return 301 https:\/\/\$\{HOST_NAME\}\\\$request_uri;/,
    );
    expect(script).toMatch(
      /listen 80 default_server;[\s\S]*?return 301 https:\/\/\$\{HOST_NAME\}\\\$request_uri;/,
    );
    expect(script).toContain("client_max_body_size 32m;");
    const staticBlock = /location \/_next\/static\/ \{[\s\S]*?\n    \}/.exec(
      script,
    )?.[0];
    expect(staticBlock).toContain("X-Content-Type-Options");
    expect(script).not.toMatch(/subjectAltName=.*127\.0\.0\.1/);
    expect(script).not.toMatch(/SAN="[^"]*(localhost|127\.0\.0\.1)/);
    expect(script).toMatch(/openssl req -x509 [^\n]*-days 397 /);
  });

  it("the Next.js server sends no X-Powered-By", async () => {
    expect(await text("next.config.ts")).toMatch(/poweredByHeader: false/);
  });

  it("the development database listens on loopback only and takes its password from the environment", async () => {
    const compose = await text("docker-compose.dev.yml");
    expect(compose).toContain('"127.0.0.1:5432:5432"');
    expect(compose).toContain("${POSTGRES_PASSWORD:-");
    expect(compose).not.toMatch(/^\s+- "5432:5432"/m);
  });
});

describe("L-13 watch budget per enrollment", () => {
  const t0 = new Date("2032-01-01T10:00:00Z");
  const at = (sec: number) => new Date(t0.getTime() + sec * 1000);

  it("parallel reports for two lessons share one real-time budget", async () => {
    const teacher = await person("INSTRUCTOR");
    const learner = await person("PARTICIPANT");
    const course = await publishedCourse(
      teacher.authz,
      `Bütçe ${randomUUID()}`,
      {
        outline: [2],
        lessonDurationSec: 100,
      },
    );
    await enroll(learner.authz, course.id);
    const view = await getLearning(learner.authz, course.id);
    const [a, b] = view.sections[0].lessons;

    const openA = await recordWatch(
      learner.authz,
      a.id,
      { intervals: [] },
      at(0),
    );
    const openB = await recordWatch(
      learner.authz,
      b.id,
      { intervals: [] },
      at(0),
    );
    // 15 s of real time pass; both players claim 30 s of video each.
    const ra = await recordWatch(
      learner.authz,
      a.id,
      { sessionId: openA.sessionId, intervals: [{ start: 0, end: 30 }] },
      at(15),
    );
    const rb = await recordWatch(
      learner.authz,
      b.id,
      { sessionId: openB.sessionId, intervals: [{ start: 0, end: 30 }] },
      at(15),
    );
    // 15 s x WATCH_MAX_RATE + slack for the first, only the slack for the second.
    expect(ra.coveredSec).toBe(30);
    expect(rb.coveredSec).toBeLessThanOrEqual(config.WATCH_SIGNAL_SLACK_SEC);
    const enrollment = await prisma.enrollment.findFirstOrThrow({
      where: { userId: learner.user.id },
    });
    expect(enrollment.lastWatchSignalAt?.getTime()).toBe(at(15).getTime());
  });
});
