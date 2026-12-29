// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  AccountLockedError,
  AuthMethodDisabledError,
  InvalidCredentialsError,
  LoginUnavailableError,
  login,
} from "@/modules/auth/local";
import {
  getAuthMethods,
  LastMethodError,
  setAuthMethod,
} from "@/modules/auth/methods";
import {
  LDAP_PRESET,
  runDirectorySync,
  updateDirectoryConnection,
  type DirectoryConnectionInput,
} from "@/modules/directory";
import { provisionOrLinkUser } from "@/modules/auth/saml/provision";
import { hashPassword } from "@/modules/auth/local";
import {
  ADMIN_DN,
  ADMIN_PASSWORD,
  BASE,
  slapdAvailable,
  startTestDirectory,
  type TestDirectory,
} from "../support/slapd";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";

let dir: TestDirectory;
let actorId: string;
const createdUserIds: string[] = [];

function connection(
  overrides: Partial<DirectoryConnectionInput> = {},
): DirectoryConnectionInput {
  return {
    enabled: true,
    type: "LDAP",
    url: dir.url,
    startTls: false,
    caCertificate: null,
    bindDn: ADMIN_DN,
    bindPassword: ADMIN_PASSWORD,
    userBase: `ou=people,${BASE}`,
    userFilter: LDAP_PRESET.userFilter,
    groupBase: `ou=groups,${BASE}`,
    groupFilter: LDAP_PRESET.groupFilter,
    attributeMap: {
      ...LDAP_PRESET.attributeMap,
      groupMemberDns: [...LDAP_PRESET.attributeMap.groupMemberDns],
    },
    nestedGroups: true,
    syncIntervalMinutes: 60,
    ...overrides,
  };
}

/** A unique client address per test keeps the per-IP rate limit out of the way. */
function ip() {
  return `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
}

async function clearAttempts() {
  // The per-identifier rate limit persists in the shared test database.
  await prisma.loginAttempt.deleteMany({
    where: {
      OR: [
        {
          email: {
            in: ["alice", "bob", "*", "alice)(uid=*", "alice@example.org"],
          },
        },
        { email: { endsWith: "@editortest.local" } },
      ],
    },
  });
}

async function resetUser(email: string) {
  await prisma.user.updateMany({
    where: { email },
    data: { failedLoginCount: 0, lockedUntil: null, status: "ACTIVE" },
  });
}

describe.skipIf(!slapdAvailable)("login through LDAP bind", () => {
  beforeAll(async () => {
    await bootstrapSystemData(prisma);
    config.ALLOW_INSECURE_LDAP = true;
    dir = await startTestDirectory();
    const actor = await prisma.user.create({
      data: {
        email: `ldaplogin-actor-${randomUUID()}@editortest.local`,
        displayName: "Actor",
        firstName: "A",
        lastName: "B",
        authProvider: "LOCAL",
        passwordHash: "argon2id$fake$hash$for$testing",
      },
    });
    actorId = actor.id;
    createdUserIds.push(actor.id);
    await prisma.user.deleteMany({ where: { source: "DIRECTORY" } });
    await prisma.group.deleteMany({ where: { source: "DIRECTORY" } });
    await updateDirectoryConnection(connection(), actorId);
    await runDirectorySync({ dryRun: false, trigger: "manual", actorId });
  });

  beforeEach(async () => {
    await clearAttempts();
    await resetUser("alice@example.org");
    await resetUser("bob@example.org");
    for (const method of ["LOCAL", "LDAP", "SAML"] as const) {
      await prisma.authMethodSetting.update({
        where: { method },
        data: { enabled: true },
      });
    }
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { OR: [{ source: "DIRECTORY" }, { id: { in: createdUserIds } }] },
    });
    await prisma.group.deleteMany({ where: { source: "DIRECTORY" } });
    await prisma.directoryConnection.update({
      where: { id: 1 },
      data: { enabled: false },
    });
    await dir.stop();
    await prisma.$disconnect();
  });

  it("signs a directory user in with their username or e-mail, and the session says LDAP", async () => {
    const byName = await login({
      identifier: "alice",
      password: "alice-pass-123",
      ipAddress: ip(),
    });
    expect(byName.method).toBe("LDAP");
    expect(byName.user.email).toBe("alice@example.org");

    const byMail = await login({
      identifier: "Alice@Example.org",
      password: "alice-pass-123",
      ipAddress: ip(),
    });
    expect(byMail.user.id).toBe(byName.user.id);
  });

  it("never stores the password anywhere", async () => {
    await login({
      identifier: "bob",
      password: "bob-pass-123",
      ipAddress: ip(),
    });
    const bob = await prisma.user.findUniqueOrThrow({
      where: { email: "bob@example.org" },
    });
    expect(bob.passwordHash).toBeNull();
    const logs = JSON.stringify(
      await prisma.auditLog.findMany({ where: { actorId: bob.id } }),
      (_key, value) => (typeof value === "bigint" ? value.toString() : value),
    );
    expect(logs).not.toContain("bob-pass-123");
    expect(
      JSON.stringify(
        await prisma.loginAttempt.findMany({ where: { userId: bob.id } }),
        (_key, value) => (typeof value === "bigint" ? value.toString() : value),
      ),
    ).not.toContain("bob-pass-123");
  });

  it("rejects a wrong password and counts it", async () => {
    await expect(
      login({ identifier: "alice", password: "wrong", ipAddress: ip() }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
    const alice = await prisma.user.findUniqueOrThrow({
      where: { email: "alice@example.org" },
    });
    expect(alice.failedLoginCount).toBe(1);
  });

  it("rejects an empty password without asking the directory (an empty bind password is an anonymous bind)", async () => {
    await expect(
      login({ identifier: "alice", password: "", ipAddress: ip() }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it("locks the LMS account at the LDAP threshold, before any directory lockout could trigger", async () => {
    const threshold = config.LDAP_LOCKOUT_THRESHOLD;
    for (let i = 0; i < threshold - 1; i++) {
      await expect(
        login({ identifier: "bob", password: "nope", ipAddress: ip() }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    }
    await expect(
      login({ identifier: "bob", password: "nope", ipAddress: ip() }),
    ).rejects.toBeInstanceOf(AccountLockedError);
    // Even the right password is refused while locked.
    await expect(
      login({ identifier: "bob", password: "bob-pass-123", ipAddress: ip() }),
    ).rejects.toBeInstanceOf(AccountLockedError);
  });

  it("treats LDAP filter metacharacters in the username as plain text", async () => {
    await expect(
      login({
        identifier: "alice)(uid=*",
        password: "alice-pass-123",
        ipAddress: ip(),
      }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
    await expect(
      login({ identifier: "*", password: "alice-pass-123", ipAddress: ip() }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it("refuses when the directory object is not the one LMS knows (reused username)", async () => {
    const alice = await prisma.user.findUniqueOrThrow({
      where: { email: "alice@example.org" },
    });
    const original = alice.externalId;
    await prisma.user.update({
      where: { id: alice.id },
      data: { externalId: randomUUID() },
    });
    try {
      await expect(
        login({
          identifier: "alice",
          password: "alice-pass-123",
          ipAddress: ip(),
        }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    } finally {
      await prisma.user.update({
        where: { id: alice.id },
        data: { externalId: original },
      });
    }
  });

  it("reports an unreachable directory as unavailable and does not count it as a failed attempt", async () => {
    await updateDirectoryConnection(
      connection({ url: "ldap://127.0.0.1:1" }),
      actorId,
    );
    try {
      await expect(
        login({
          identifier: "alice",
          password: "alice-pass-123",
          ipAddress: ip(),
        }),
      ).rejects.toBeInstanceOf(LoginUnavailableError);
      const alice = await prisma.user.findUniqueOrThrow({
        where: { email: "alice@example.org" },
      });
      expect(alice.failedLoginCount).toBe(0);
    } finally {
      await updateDirectoryConnection(connection(), actorId);
    }
  });

  describe("login methods", () => {
    it("a switched-off LDAP method is refused, and local users are unaffected", async () => {
      await setAuthMethod("LDAP", false, actorId);
      await expect(
        login({
          identifier: "alice",
          password: "alice-pass-123",
          ipAddress: ip(),
        }),
      ).rejects.toBeInstanceOf(AuthMethodDisabledError);
      expect((await getAuthMethods()).ldap).toBe(false);

      const email = `localuser-${randomUUID()}@editortest.local`;
      const local = await prisma.user.create({
        data: {
          email,
          displayName: "Local",
          firstName: "L",
          lastName: "U",
          authProvider: "LOCAL",
          passwordHash: await hashPassword("Correct-Horse-9!"),
        },
      });
      createdUserIds.push(local.id);
      const ok = await login({
        identifier: email,
        password: "Correct-Horse-9!",
        ipAddress: ip(),
      });
      expect(ok.method).toBe("LOCAL");
    });

    it("a switched-off local method is refused", async () => {
      const email = `localoff-${randomUUID()}@editortest.local`;
      const local = await prisma.user.create({
        data: {
          email,
          displayName: "Local",
          firstName: "L",
          lastName: "U",
          authProvider: "LOCAL",
          passwordHash: await hashPassword("Correct-Horse-9!"),
        },
      });
      createdUserIds.push(local.id);
      await setAuthMethod("LOCAL", false, actorId);
      await expect(
        login({
          identifier: email,
          password: "Correct-Horse-9!",
          ipAddress: ip(),
        }),
      ).rejects.toBeInstanceOf(AuthMethodDisabledError);
    });

    it("refuses to switch off the last usable method", async () => {
      // SAML is not configured in this environment's directory-free sense, so
      // with LDAP off, LOCAL is the only usable method left.
      await setAuthMethod("LDAP", false, actorId);
      const state = await getAuthMethods();
      if (!state.saml) {
        await expect(
          setAuthMethod("LOCAL", false, actorId),
        ).rejects.toBeInstanceOf(LastMethodError);
      }
    });

    it("hides unavailable methods: LDAP only appears while a directory connection is enabled", async () => {
      expect((await getAuthMethods()).ldap).toBe(true);
      await prisma.directoryConnection.update({
        where: { id: 1 },
        data: { enabled: false },
      });
      try {
        expect((await getAuthMethods()).ldap).toBe(false);
      } finally {
        await prisma.directoryConnection.update({
          where: { id: 1 },
          data: { enabled: true },
        });
      }
    });
  });

  describe("SAML for directory users", () => {
    it("lets an imported user sign in through SAML without changing their directory-owned profile", async () => {
      const bob = await prisma.user.findUniqueOrThrow({
        where: { email: "bob@example.org" },
      });
      const user = await provisionOrLinkUser({
        email: "bob@example.org",
        externalIdentityId: `entra-${randomUUID()}`,
        displayName: "Bob Entra Name",
        firstName: "Hijack",
        lastName: "Hijack",
        jobTitle: "CEO",
        groups: [],
      });
      expect(user.id).toBe(bob.id);
      expect(user.source).toBe("DIRECTORY");
      expect(user.displayName).toBe(bob.displayName);
      expect(user.jobTitle).toBe(bob.jobTitle);
      expect(user.externalIdentityId).toMatch(/^entra-/);
    });
  });
});
