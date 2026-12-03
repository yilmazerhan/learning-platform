/**
 * Starts a throwaway OpenLDAP server on a random local port for integration
 * tests, seeded with a small company. Real protocol, real filters, real
 * binds — only the directory *content* is synthetic. `slapdAvailable` is
 * false where OpenLDAP is not installed and the dependent tests skip.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "ldapts";

export const slapdAvailable =
  existsSync("/usr/sbin/slapd") && existsSync("/etc/ldap/schema/core.schema");

export const BASE = "dc=example,dc=org";
export const ADMIN_DN = `cn=admin,${BASE}`;
export const ADMIN_PASSWORD = "admin-secret";

export interface TestDirectory {
  url: string;
  dir: string;
  stop(): Promise<void>;
  /** An admin-bound ldapts client for mutating the directory mid-test. */
  admin(): Promise<Client>;
}

const SEED = `dn: ${BASE}
objectClass: top
objectClass: dcObject
objectClass: organization
o: Example
dc: example

dn: ou=people,${BASE}
objectClass: organizationalUnit
ou: people

dn: ou=groups,${BASE}
objectClass: organizationalUnit
ou: groups

dn: uid=alice,ou=people,${BASE}
objectClass: inetOrgPerson
uid: alice
cn: Alice Yılmaz
givenName: Alice
sn: Yılmaz
mail: Alice@example.org
title: Eğitmen
departmentNumber: Bilgi Güvenliği
userPassword: alice-pass-123

dn: uid=bob,ou=people,${BASE}
objectClass: inetOrgPerson
uid: bob
cn: Bob Kaya
givenName: Bob
sn: Kaya
mail: bob@example.org
departmentNumber: Bilgi Güvenliği
manager: uid=alice,ou=people,${BASE}
userPassword: bob-pass-123

dn: uid=carol,ou=people,${BASE}
objectClass: inetOrgPerson
uid: carol
cn: Carol Demir
sn: Demir
userPassword: carol-pass-123

dn: uid=dave,ou=people,${BASE}
objectClass: inetOrgPerson
uid: dave
cn: Dave Çelik
givenName: Dave
sn: Çelik
mail: dave@example.org
departmentNumber: Satış
userPassword: dave-pass-123

dn: cn=egitmenler,ou=groups,${BASE}
objectClass: groupOfNames
cn: egitmenler
description: Eğitmenler
member: uid=alice,ou=people,${BASE}

dn: cn=yoneticiler,ou=groups,${BASE}
objectClass: groupOfNames
cn: yoneticiler
member: cn=egitmenler,ou=groups,${BASE}
member: uid=bob,ou=people,${BASE}
`;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function waitUntilUp(
  url: string,
  exited: () => string | null,
): Promise<void> {
  for (let i = 0; i < 150; i++) {
    const early = exited();
    if (early !== null) throw new Error(`slapd exited: ${early}`);
    const client = new Client({ url, connectTimeout: 500, timeout: 500 });
    try {
      await client.bind(ADMIN_DN, ADMIN_PASSWORD);
      await client.unbind();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(
    `slapd did not start in time: ${exited() ?? "still running"}`,
  );
}

export async function startTestDirectory(): Promise<TestDirectory> {
  const dir = mkdtempSync(path.join(tmpdir(), "lms-slapd-"));
  const dataDir = path.join(dir, "data");
  execFileSync("mkdir", ["-p", dataDir]);
  const conf = path.join(dir, "slapd.conf");
  writeFileSync(
    conf,
    `include /etc/ldap/schema/core.schema
include /etc/ldap/schema/cosine.schema
include /etc/ldap/schema/inetorgperson.schema
include /etc/ldap/schema/nis.schema
pidfile ${dir}/slapd.pid
modulepath /usr/lib/ldap
moduleload back_mdb
database mdb
maxsize 104857600
suffix "${BASE}"
rootdn "${ADMIN_DN}"
rootpw ${ADMIN_PASSWORD}
directory ${dataDir}
index objectClass eq
index uid eq
`,
  );
  writeFileSync(path.join(dir, "seed.ldif"), SEED);
  execFileSync(
    "/usr/sbin/slapadd",
    ["-f", conf, "-l", path.join(dir, "seed.ldif")],
    {
      stdio: "ignore",
    },
  );

  const port = await freePort();
  const url = `ldap://127.0.0.1:${port}`;
  // Keep slapd's own output: when it fails to start (an AppArmor profile, a
  // missing module) the reason is only ever printed here.
  const proc: ChildProcess = spawn(
    "/usr/sbin/slapd",
    [
      "-f",
      conf,
      "-h",
      url,
      "-d",
      "256",
      // slapd drops to this user at start-up; as root that must be named, and
      // anyone else cannot switch users (it fails with "Could not set real group id").
      ...(process.getuid?.() === 0 ? ["-u", "root"] : []),
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  let exitCode: number | null = null;
  const collect = (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-2000);
  };
  proc.stdout?.on("data", collect);
  proc.stderr?.on("data", collect);
  proc.on("exit", (code, signal) => {
    exitCode = code ?? -1;
    if (signal) output += ` (signal ${signal})`;
  });
  await waitUntilUp(url, () =>
    exitCode === null ? null : `code ${exitCode}\n${output.trim()}`,
  );

  return {
    url,
    dir,
    async stop() {
      proc.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 200));
      rmSync(dir, { recursive: true, force: true });
    },
    async admin() {
      const client = new Client({ url });
      await client.bind(ADMIN_DN, ADMIN_PASSWORD);
      return client;
    },
  };
}
