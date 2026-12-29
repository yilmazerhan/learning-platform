// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const log = vi.hoisted(() => {
  const calls: { level: string; obj: unknown; msg: unknown }[] = [];
  const make = (level: string) => (obj: unknown, msg?: unknown) => {
    calls.push({ level, obj, msg });
  };
  const stub: Record<string, unknown> = {
    trace: make("trace"),
    debug: make("debug"),
    info: make("info"),
    warn: make("warn"),
    error: make("error"),
    fatal: make("fatal"),
  };
  stub.child = () => stub;
  return { calls, stub };
});
vi.mock("@/server/logger", () => ({
  createLogger: () => log.stub,
  appLogger: log.stub,
  securityLogger: log.stub,
  authLogger: log.stub,
  auditLogger: log.stub,
  workerLogger: log.stub,
  httpLogger: log.stub,
}));

import { prisma } from "@/server/db";
import { createSession, SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { writeAudit } from "@/modules/audit";
import { childEnv } from "@/modules/media/ffmpeg";
import { protectedHandler } from "@/server/http/handler";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { cleanup, person } from "../support/courses";

/**
 * Second security assessment, infrastructure findings INF-1..INF-10 and
 * INJ-3..INJ-6: install script, backup/restore, nginx, systemd, CI, TLS
 * upload, audit TRUNCATE guard, ffmpeg environment, security logging.
 */

const root = path.resolve(__dirname, "../..");
const text = (rel: string) => readFile(path.join(root, rel), "utf8");
const isRoot = process.getuid?.() === 0;

beforeAll(async () => {
  await bootstrapSystemData(prisma);
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("shell scripts parse", () => {
  for (const f of [
    "scripts/install-ubuntu.sh",
    "scripts/backup.sh",
    "scripts/restore.sh",
    "scripts/backup-common.sh",
  ]) {
    it(`bash -n ${f}`, () => {
      execFileSync("bash", ["-n", path.join(root, f)]);
    });
  }
});

describe("INF-1 / INJ-3: nginx workers are not in the lms group", () => {
  it("never adds www-data to the app group, and removes an old membership", async () => {
    const s = await text("scripts/install-ubuntu.sh");
    expect(s).not.toMatch(/usermod\s+-aG[^\n]*www-data/);
    expect(s).toMatch(/gpasswd -d www-data/);
  });
  it("keeps the TLS key private from the start (0600)", async () => {
    const s = await text("scripts/install-ubuntu.sh");
    expect(s).toMatch(/install -m 0600[^\n]*server\.key/);
    expect(s).toMatch(/umask 077; openssl req/);
  });
});

describe("INJ-4 / INJ-5: installer input handling", () => {
  const run = (...args: string[]) =>
    spawnSync(
      "bash",
      [path.join(root, "scripts/install-ubuntu.sh"), "--check", ...args],
      { encoding: "utf8" },
    );
  const hostile = [
    "a;touch /tmp/pwn",
    "a'b",
    "a b",
    "a\nb",
    "a#b",
    "a&b",
    "a\\b",
    "a}b",
    "-a.example.com",
    "a..b",
    "[::1]",
    "a$(id)",
  ];
  for (const host of hostile) {
    it(`rejects --host ${JSON.stringify(host)}`, () => {
      const r = run("--host", host);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("--host");
    });
  }
  for (const email of [
    "x'; id; '@a.com",
    "a b@c.com",
    "a@b",
    "a@b.c\nd",
    "$(id)@a.com",
    "",
  ]) {
    it(`rejects --admin-email ${JSON.stringify(email)}`, () => {
      const r = run("--admin-email", email || "x");
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("--admin-email");
    });
  }
  it("rejects control characters in the admin name and password", () => {
    expect(run("--admin-name", "A\nB").stderr).toContain("--admin-name");
    expect(run("--admin-password", "p\nq").stderr).toContain("parola");
  });
  it("accepts quote-containing passwords and names (they never reach a shell string)", () => {
    const r = run(
      "--host",
      "egitim.example.com",
      "--admin-name",
      'O\'Brien "Bob" $(id)',
      "--admin-password",
      "x'; touch /tmp/pwn; '\"",
      "--admin-email",
      "admin@sirket.local",
    );
    // Not rejected by validation (it may still stop at the OS checks of the host).
    expect(r.stderr).not.toContain("--admin-name");
    expect(r.stderr).not.toContain("parola");
    expect(r.stderr).not.toContain("--host");
    expect(existsSync("/tmp/pwn")).toBe(false);
  });

  it("passes secrets via stdin / files and not on command lines", async () => {
    const s = await text("scripts/install-ubuntu.sh");
    expect(s).not.toMatch(/BOOTSTRAP_ADMIN_PASSWORD='\$ADMIN_PASSWORD'/);
    expect(s).toMatch(/printf '%s\\0%s\\0%s\\0'/);
    expect(s).not.toMatch(/psql_admin "CREATE ROLE[^\n]*\|\| /);
    expect(s).toMatch(
      /psql_admin\(\) \{ printf '%s\\n' "\$1" \| su - postgres/,
    );
    expect(s).not.toContain("$BASH_COMMAND");
    // never sourced by root
    expect(s).not.toMatch(/DB_PASSWORD="\$\(set -a; \. "\$ENV_FILE"/);
    expect(s).toMatch(/APP_URL="https:\/\/\$\{HOST_NAME\}"/);
  });

  it("does not ship dev helpers and generates the backup key and timer", async () => {
    const s = await text("scripts/install-ubuntu.sh");
    expect(s).toContain("--exclude /prisma/delete-user-by-email.ts");
    expect(s).toContain("--exclude /prisma/reset-demo-login-attempts.ts");
    expect(s).toContain('openssl rand -base64 48 > "$BACKUP_KEY"');
    expect(s).toContain("lms-backup.timer");
    expect(s).toContain("Persistent=true");
  });
});

describe("INF-4: base image and CI", () => {
  it("pins a current Node 22 and no longer 22.11.0", async () => {
    const d = await text("Dockerfile");
    expect(d).not.toContain("22.11.0");
    expect(d.match(/node:22\.\d+\.\d+-bookworm-slim/g)?.length).toBe(3);
  });
  it("CI has least-privilege permissions and a prod dependency audit", async () => {
    const c = await text(".github/workflows/ci.yml");
    expect(c).toMatch(/^permissions:\n {2}contents: read/m);
    expect(c).toContain("npm audit --omit=dev --audit-level=high");
  });
  it("the stale systemd/ directory of another project is gone", () => {
    expect(existsSync(path.join(root, "systemd"))).toBe(false);
  });
});

describe("hardening: systemd units and nginx", () => {
  it("hardens the web and worker units, without MemoryDenyWriteExecute", async () => {
    const s = await text("scripts/install-ubuntu.sh");
    for (const opt of [
      "ProtectSystem=strict",
      "ProtectHome=true",
      "PrivateDevices=true",
      "CapabilityBoundingSet=",
      "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6",
      "SystemCallFilter=@system-service",
      "LimitNOFILE=",
      "NoNewPrivileges=true",
    ]) {
      expect(s).toContain(opt);
    }
    expect(s).not.toMatch(/^MemoryDenyWriteExecute=/m);
  });
  for (const f of ["nginx/nginx.conf"]) {
    it(`${f} limits requests and slow clients`, async () => {
      const n = await text(f);
      expect(n).toMatch(/limit_req_zone[^\n]*zone=lms_auth/);
      expect(n).toMatch(
        /location \/api\/v1\/auth\/ \{[^}]*limit_req zone=lms_auth/,
      );
      expect(n).toContain("client_header_timeout");
      expect(n).toContain("client_body_timeout");
      expect(n).toContain("limit_conn");
      expect(n).toContain("ssl_session_tickets off");
    });
  }
  it("the installer's nginx config has the same limits", async () => {
    const s = await text("scripts/install-ubuntu.sh");
    expect(s).toMatch(/limit_req_zone \\\$binary_remote_addr zone=lms_auth/);
    expect(s).toMatch(
      /location \/api\/v1\/auth\/ \{[^}]*limit_req zone=lms_auth/,
    );
    expect(s).toContain("client_header_timeout 15s");
    expect(s).toContain("limit_conn lms_conn");
  });
});

describe("INF-5: audit TRUNCATE guard", () => {
  it("TRUNCATE is refused by the trigger", async () => {
    await expect(
      prisma.$executeRawUnsafe(`TRUNCATE "AuditLog"`),
    ).rejects.toThrow(/cannot be truncated/);
  });
  it("the table owner holds no TRUNCATE privilege (a non-superuser owner is refused even with the trigger off)", async () => {
    // The dev/test role is a superuser (bypasses privileges), so the ACL itself is checked.
    const rows = await prisma.$queryRaw<{ privilege_type: string }[]>`
      SELECT (aclexplode(relacl)).privilege_type AS privilege_type
      FROM pg_class WHERE relname = 'AuditLog' AND relnamespace = 'public'::regnamespace`;
    const types = rows.map((r) => r.privilege_type);
    expect(types).toContain("INSERT");
    expect(types).not.toContain("TRUNCATE");
  });
  it("keeps the existing row guards", async () => {
    await writeAudit({ action: "FIX2_INFRA", entityType: "Test" });
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM "AuditLog"`),
    ).rejects.toThrow(/cannot be deleted/);
  });
});

describe("INF-8: ffmpeg child environment", () => {
  it("carries no application secret", () => {
    process.env.SESSION_SECRET ??= "x";
    const env = childEnv();
    expect(Object.keys(env).sort()).toEqual(["LANG", "NODE_ENV", "PATH"]);
    const out = execFileSync("/usr/bin/env", [], {
      env: childEnv(),
      encoding: "utf8",
    });
    expect(out).not.toMatch(/SESSION_SECRET|SECRETS_KEY|DATABASE_URL/);
  });
  it("Prisma never logs queries (parameters bypass redaction)", async () => {
    expect(await text("src/server/db.ts")).not.toMatch(/["']query["']/);
  });
});

describe("INF-9: security log stream and trace ids", () => {
  const sec = () =>
    log.calls.filter((c) => (c.obj as { event?: string })?.event);

  it("failed logins, lockouts and denials are logged (without e-mail addresses)", async () => {
    log.calls.length = 0;
    for (const action of [
      "AUTH_LOGIN_FAILED",
      "AUTH_LOCKED_OUT",
      "AUTHZ_DENIED",
    ]) {
      await writeAudit({
        action,
        entityType: "Test",
        actorEmail: "secret-person@example.com",
        ipAddress: "10.1.2.3",
        metadata: { reason: "bad_password" },
      });
    }
    const events = sec().map((c) => (c.obj as { event: string }).event);
    expect(events).toEqual([
      "AUTH_LOGIN_FAILED",
      "AUTH_LOCKED_OUT",
      "AUTHZ_DENIED",
    ]);
    expect(JSON.stringify(sec())).not.toContain("secret-person");
    await prisma.$executeRawUnsafe(`SELECT 1`);
  });

  async function cookieFor() {
    const p = await person("PARTICIPANT");
    const { cookieValue } = await createSession({
      userId: p.user.id,
      authProvider: "LOCAL",
    });
    return `${SESSION_COOKIE_NAME}=${cookieValue}`;
  }

  it("a 500 response carries the same traceId that was logged", async () => {
    const cookie = await cookieFor();
    log.calls.length = 0;
    const handler = protectedHandler(
      { allowWithoutConsent: true },
      async () => {
        throw new Error("boom");
      },
    );
    const res = await handler(
      new NextRequest("http://localhost/api/v1/x", { headers: { cookie } }),
    );
    expect(res.status).toBe(500);
    const body = await res.json();
    const logged = log.calls.find((c) => c.level === "error");
    expect((logged?.obj as { traceId?: string }).traceId).toBe(
      body.error.traceId,
    );
    expect(JSON.stringify(body)).not.toContain("boom");
  });

  it("a CSRF failure is logged", async () => {
    const cookie = await cookieFor();
    log.calls.length = 0;
    const handler = protectedHandler(
      { allowWithoutConsent: true },
      async () => ({
        data: {},
      }),
    );
    const res = await handler(
      new NextRequest("http://localhost/api/v1/x", {
        method: "POST",
        headers: { cookie, origin: "https://evil.example" },
      }),
    );
    expect(res.status).toBe(403);
    expect(
      sec().some((c) => (c.obj as { event: string }).event === "CSRF_FAILED"),
    ).toBe(true);
  });
});

describe("INF-10: TLS upload writes the key with 0600 and unique temp names", () => {
  it("source: mode flag, wx, random suffix, serialised", async () => {
    const s = await text("src/modules/tls/service.ts");
    expect(s).toMatch(
      /writeFile\(keyTmp, keyPem, \{ mode: 0o600, flag: "wx" \}\)/,
    );
    expect(s).toContain("randomBytes(8)");
    expect(s).toContain("uploadLock");
    expect(s).not.toMatch(/`\$\{keyPath\}\.tmp`/);
  });
});

// ---------------------------------------------------------------------------
// Backup / restore, run for real in a temp directory with stub PostgreSQL tools.
// ---------------------------------------------------------------------------
const toolsAvailable = spawnSync("openssl", ["version"]).status === 0;

describe.skipIf(!isRoot || !toolsAvailable)(
  "INF-2/3/7, INJ-5/6: backup and restore",
  () => {
    let work: string;
    let bin: string;
    let storage: string;
    let backups: string;
    let envFile: string;
    let keyFile: string;
    let restoreLog: string;
    const scripts = path.join(root, "scripts");
    const PASSWORD = "p%40ss%24word"; // URL-encoded "p@ss$word"

    const sh = (
      script: string,
      args: string[],
      extra: Record<string, string> = {},
    ) =>
      spawnSync("bash", [path.join(scripts, script), ...args], {
        encoding: "utf8",
        env: {
          NODE_ENV: "test",
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          ENV_FILE: envFile,
          KEY_FILE: keyFile,
          BACKUP_DIR: backups,
          APP_DIR: path.join(work, "noapp"),
          APP_USER: "nobody",
          ...extra,
        },
      });

    const folders = async () =>
      (await readdir(backups)).filter((n) => /^\d{8}-\d{6}$/.test(n)).sort();

    beforeAll(async () => {
      work = await mkdtemp(path.join(tmpdir(), "fix2-backup-"));
      await chmod(work, 0o755);
      bin = path.join(work, "bin");
      storage = path.join(work, "storage");
      backups = path.join(work, "backups");
      envFile = path.join(work, "lms.env");
      keyFile = path.join(work, "backup.key");
      restoreLog = path.join(work, "restore.log");
      await mkdir(bin);
      await mkdir(storage);
      await mkdir(backups);
      await writeFile(keyFile, "unit-test-backup-key-0123456789abcdef\n", {
        mode: 0o600,
      });
      await writeFile(
        envFile,
        [
          "# generated",
          'APP_NAME="Eğitim Platformu"',
          `DATABASE_URL=postgresql://lms:${PASSWORD}@127.0.0.1:5432/lmsdb?schema=public`,
          `STORAGE_PATH=${storage}`,
          "SESSION_SECRET=abcDEF123",
          "",
        ].join("\n"),
      );
      // Stub PostgreSQL client tools: record argv and PGPASSWORD, never contact a database.
      const record = `echo "$0 $*" >> "${path.join(work, "argv.log")}"; echo "PGPASSWORD=$PGPASSWORD PGHOST=$PGHOST PGUSER=$PGUSER PGDATABASE=$PGDATABASE" >> "${path.join(work, "pgenv.log")}"`;
      await writeFile(
        path.join(bin, "pg_dump"),
        `#!/bin/sh\n${record}\necho FAKE-DUMP-CONTENT\n`,
        { mode: 0o755 },
      );
      await writeFile(path.join(bin, "psql"), `#!/bin/sh\n${record}\n`, {
        mode: 0o755,
      });
      await writeFile(
        path.join(bin, "pg_restore"),
        `#!/bin/sh\n${record}\ncat > "${restoreLog}"\n`,
        { mode: 0o755 },
      );
      await writeFile(path.join(bin, "systemctl"), "#!/bin/sh\nexit 0\n", {
        mode: 0o755,
      });
      await mkdir(path.join(work, "noapp"));
    });
    afterAll(async () => {
      await rm(work, { recursive: true, force: true });
    });

    it("first run is a full backup; the DB password is not on any command line", async () => {
      await writeFile(path.join(storage, "a.txt"), "A");
      await writeFile(path.join(storage, "old.txt"), "OLD");
      const r = sh("backup.sh", []);
      expect(r.status, r.stderr).toBe(0);
      const f = await folders();
      expect(f).toHaveLength(1);
      const files = await readdir(path.join(backups, f[0]));
      expect(files).toEqual(
        expect.arrayContaining([
          "db.dump.enc",
          "storage-full.tar.enc",
          "env.enc",
          "SHA256SUMS",
          "SHA256SUMS.hmac",
        ]),
      );
      const argv = await readFile(path.join(work, "argv.log"), "utf8");
      expect(argv).not.toContain("@");
      expect(argv).not.toContain("p%40ss");
      expect(argv).not.toContain("p@ss");
      // decoded password reaches the tools through the environment only
      expect(await readFile(path.join(work, "pgenv.log"), "utf8")).toContain(
        "PGPASSWORD=p@ss$word PGHOST=127.0.0.1 PGUSER=lms PGDATABASE=lmsdb",
      );
      // encrypted: plaintext is not in the file
      const enc = await readFile(path.join(backups, f[0], "db.dump.enc"));
      expect(enc.includes("FAKE-DUMP")).toBe(false);
    });

    it("the second run is incremental; after FULL_EVERY_DAYS a new full backup is made (snapshot mtime bug)", async () => {
      await new Promise((r) => setTimeout(r, 1100)); // distinct folder name
      await writeFile(path.join(storage, "b.txt"), "B");
      await rm(path.join(storage, "old.txt"));
      expect(sh("backup.sh", []).status).toBe(0);
      let f = await folders();
      expect(f).toHaveLength(2);
      expect(await readdir(path.join(backups, f[1]))).toContain(
        "storage-incr-1.tar.enc",
      );

      // 40 days pass: the snapshot file is touched by every run, the last-full stamp is not.
      execFileSync("touch", [
        "-d",
        "40 days ago",
        path.join(backups, "last-full"),
      ]);
      await new Promise((r) => setTimeout(r, 1100));
      expect(sh("backup.sh", []).status).toBe(0);
      f = await folders();
      expect(f).toHaveLength(3);
      expect(await readdir(path.join(backups, f[2]))).toContain(
        "storage-full.tar.enc",
      );
    });

    it("restore of the incremental backup reproduces the tree (full + incremental, deletions applied)", async () => {
      const f = await folders();
      // the chain for f[1] is f[0] (full) + f[1] (incr): f[2] (a newer full) is ignored
      const target = path.join(work, "restored");
      const env2 = path.join(work, "lms2.env");
      await writeFile(
        env2,
        (await readFile(envFile, "utf8")).replace(storage, target),
      );
      const r = sh("restore.sh", [path.join(backups, f[1])], {
        ENV_FILE: env2,
      });
      expect(r.status, r.stderr + r.stdout).toBe(0);
      expect((await readdir(target)).sort()).toEqual(["a.txt", "b.txt"]);
      expect(await readFile(restoreLog, "utf8")).toContain("FAKE-DUMP-CONTENT");
      const st = await stat(target);
      expect(st.uid).not.toBe(0); // extracted as the app user, not root
    });

    async function tamperedCopy(
      name: string,
      mutate: (dir: string) => Promise<void>,
    ) {
      const f = await folders();
      const dst = path.join(work, "tamper", name, "20200101-000000");
      await mkdir(dst, { recursive: true });
      execFileSync("cp", ["-a", `${path.join(backups, f[0])}/.`, dst]);
      await mutate(dst);
      await rm(restoreLog, { force: true });
      const env2 = path.join(work, `${name}.env`);
      await writeFile(
        env2,
        (await readFile(envFile, "utf8")).replace(
          storage,
          path.join(work, `r-${name}`),
        ),
      );
      const r = sh("restore.sh", [dst], { ENV_FILE: env2 });
      return {
        r,
        restored: existsSync(restoreLog),
        target: path.join(work, `r-${name}`),
      };
    }
    const flip = async (file: string) => {
      const b = await readFile(file);
      b[40] ^= 0x01;
      await writeFile(file, b);
    };

    for (const name of ["db.dump.enc", "storage-full.tar.enc", "env.enc"]) {
      it(`a flipped byte in ${name} aborts restore before anything is used`, async () => {
        const { r, restored, target } = await tamperedCopy(
          `flip-${name}`,
          (d) => flip(path.join(d, name)),
        );
        expect(r.status).not.toBe(0);
        expect(restored).toBe(false);
        expect(existsSync(target)).toBe(false);
      });
    }

    it("rewriting SHA256SUMS to match a tampered file does not help (HMAC)", async () => {
      const { r, restored } = await tamperedCopy("resum", async (d) => {
        await flip(path.join(d, "env.enc"));
        const sums = (await readdir(d))
          .filter((n) => n.endsWith(".enc"))
          .sort()
          .map(async (n) => {
            const h = createHash("sha256")
              .update(await readFile(path.join(d, n)))
              .digest("hex");
            return `${h}  ./${n}`;
          });
        await writeFile(
          path.join(d, "SHA256SUMS"),
          `${(await Promise.all(sums)).join("\n")}\n`,
        );
      });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("HMAC");
      expect(restored).toBe(false);
    });

    it("a backup without SHA256SUMS.hmac (legacy/unauthenticated) is refused", async () => {
      const { r, restored } = await tamperedCopy("nohmac", (d) =>
        rm(path.join(d, "SHA256SUMS.hmac")),
      );
      expect(r.status).not.toBe(0);
      expect(restored).toBe(false);
    });

    it("--with-env never executes the decrypted environment file", async () => {
      const f = await folders();
      const dst = path.join(work, "evil", "20200101-000000");
      await mkdir(dst, { recursive: true });
      execFileSync("cp", ["-a", `${path.join(backups, f[0])}/.`, dst]);
      // A validly keyed backup whose env file carries a command (attacker holding the key, or a poisoned source).
      const marker = path.join(work, "pwned");
      const evil = `DATABASE_URL=postgresql://a:b@h/d\nSTORAGE_PATH=/tmp/x\nX=$(touch ${marker})\n`;
      const evilFile = path.join(work, "evil.env");
      await writeFile(evilFile, evil);
      execFileSync("bash", [
        "-c",
        `. "${scripts}/backup-common.sh"; KEY_FILE="${keyFile}"; enc < "${evilFile}" > "${dst}/env.enc"; write_manifest "${dst}"`,
      ]);
      const env2 = path.join(work, "evil-target.env");
      await writeFile(env2, await readFile(envFile, "utf8"));
      const r = sh("restore.sh", [dst, "--with-env"], { ENV_FILE: env2 });
      expect(r.status).not.toBe(0);
      expect(existsSync(marker)).toBe(false);
      expect(await readFile(env2, "utf8")).not.toContain("touch");
    });

    it("retention keeps a restorable chain: an old full is only dropped once a newer full is older than KEEP_DAYS too", async () => {
      // Fake an old chain: full (2020-01-01), incr, newer full (2020-02-01), incr, all older than KEEP_DAYS.
      for (const [n, kind] of [
        ["20200101-000000", "storage-full.tar.enc"],
        ["20200102-000000", "storage-incr-1.tar.enc"],
        ["20200201-000000", "storage-full.tar.enc"],
        ["20200202-000000", "storage-incr-2.tar.enc"],
      ] as const) {
        await mkdir(path.join(backups, n));
        await writeFile(path.join(backups, n, kind), "x");
      }
      await new Promise((r) => setTimeout(r, 1100));
      expect(sh("backup.sh", []).status).toBe(0);
      const f = await folders();
      // everything before the newest old full (20200201) is gone; it and everything after stay
      expect(f).not.toContain("20200101-000000");
      expect(f).not.toContain("20200102-000000");
      expect(f).toContain("20200201-000000");
      expect(f).toContain("20200202-000000");
      expect(f.length).toBeGreaterThanOrEqual(6);
    });

    it("with a single old full and nothing newer to anchor on, nothing is deleted", async () => {
      const solo = await mkdtemp(path.join(tmpdir(), "fix2-solo-"));
      try {
        await mkdir(path.join(solo, "20200101-000000"));
        await writeFile(
          path.join(solo, "20200101-000000", "storage-full.tar.enc"),
          "x",
        );
        await mkdir(path.join(solo, "20200105-000000"));
        await writeFile(
          path.join(solo, "20200105-000000", "storage-incr-1.tar.enc"),
          "x",
        );
        const r = sh("backup.sh", [], { BACKUP_DIR: solo });
        expect(r.status, r.stderr).toBe(0);
        const names = (await readdir(solo)).filter((n) =>
          /^\d{8}-\d{6}$/.test(n),
        );
        expect(names).toContain("20200101-000000");
        expect(names).toContain("20200105-000000");
      } finally {
        await rm(solo, { recursive: true, force: true });
      }
    });
  },
);

describe("environment file parser (no `source`)", () => {
  const check = (content: string) =>
    spawnSync(
      "bash",
      [
        "-c",
        `. "${root}/scripts/backup-common.sh"; f=$(mktemp); printf '%s' "$1" > "$f"; env_file_is_safe "$f"`,
        "x",
        content,
      ],
      { encoding: "utf8" },
    ).status;
  it("accepts what the installer writes", async () => {
    expect(
      check(
        [
          "# c",
          'APP_NAME="Eğitim Platformu"',
          "DATABASE_URL=postgresql://lms:Ab12@127.0.0.1:5432/lms?schema=public",
          'APP_URL="https://egitim.sirket.local"',
          "",
        ].join("\n"),
      ),
    ).toBe(0);
  });
  for (const bad of [
    "X=$(id)",
    "X=`id`",
    "X=a;id",
    "X=a b",
    "X='a'",
    'X="a$HOME"',
    "x=lower",
    "X=a&b",
    "X=a|b",
    "export X=1",
    "id>/tmp/p",
  ]) {
    it(`rejects ${JSON.stringify(bad)}`, () => {
      expect(check(`${bad}\n`)).not.toBe(0);
    });
  }
});
