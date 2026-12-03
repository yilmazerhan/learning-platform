// @vitest-environment node
import { randomUUID } from "node:crypto";
import { Attribute, Change } from "ldapts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { createSession } from "@/modules/auth/session";
import {
  directoryConnectionSchema,
  getDirectoryConnection,
  LDAP_PRESET,
  runDirectorySync,
  SyncSafetyError,
  testDirectoryConnection,
  updateDirectoryConnection,
  type DirectoryConnectionInput,
} from "@/modules/directory";
import {
  ADMIN_DN,
  ADMIN_PASSWORD,
  BASE,
  slapdAvailable,
  startTestDirectory,
  type TestDirectory,
} from "../support/slapd";

let dir: TestDirectory;
let actorId: string;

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

async function wipeDirectoryData() {
  await prisma.user.deleteMany({
    where: {
      OR: [
        { source: "DIRECTORY" },
        { email: { in: ["erin-local@example.org", "frank-saml@example.org"] } },
      ],
    },
  });
  await prisma.group.deleteMany({ where: { source: "DIRECTORY" } });
  await prisma.department.deleteMany({
    where: { key: { in: ["bilgi-guvenligi", "satis"] } },
  });
}

describe.skipIf(!slapdAvailable)("directory sync against OpenLDAP", () => {
  beforeAll(async () => {
    config.ALLOW_INSECURE_LDAP = true;
    dir = await startTestDirectory();
    const actor = await prisma.user.create({
      data: {
        email: `dir-actor-${randomUUID()}@editortest.local`,
        displayName: "Dir Actor",
        firstName: "Dir",
        lastName: "Actor",
        authProvider: "LOCAL",
        passwordHash: "argon2id$fake$hash$for$testing",
      },
    });
    actorId = actor.id;
    await wipeDirectoryData();
    await updateDirectoryConnection(connection(), actorId);
  });

  afterAll(async () => {
    await wipeDirectoryData();
    await prisma.user.deleteMany({
      where: { email: { startsWith: "dir-actor-" } },
    });
    await prisma.directoryConnection.update({
      where: { id: 1 },
      data: { enabled: false },
    });
    await dir.stop();
    await prisma.$disconnect();
  });

  describe("connection settings", () => {
    it("encrypts the bind password and never returns it", async () => {
      const dto = await getDirectoryConnection();
      expect(dto.hasBindPassword).toBe(true);
      expect(JSON.stringify(dto)).not.toContain(ADMIN_PASSWORD);
      const row = await prisma.directoryConnection.findUniqueOrThrow({
        where: { id: 1 },
      });
      expect(row.bindPasswordEnc).toMatch(/^v1:/);

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: "DIRECTORY_CONNECTION_UPDATED" },
        orderBy: { createdAt: "desc" },
      });
      expect(JSON.stringify(audit.metadata)).not.toContain(ADMIN_PASSWORD);
    });

    it("keeps the stored password when none is sent", async () => {
      const { bindPassword: _omit, ...rest } = connection();
      void _omit;
      await updateDirectoryConnection(rest, actorId);
      expect((await getDirectoryConnection()).hasBindPassword).toBe(true);
    });

    it("schedules the sync job from the interval, and switches it off with the connection", async () => {
      await updateDirectoryConnection(
        connection({ syncIntervalMinutes: 15 }),
        actorId,
      );
      let schedule = await prisma.jobSchedule.findUniqueOrThrow({
        where: { key: "directory-sync" },
      });
      expect(schedule.cronExpression).toBe("*/15 * * * *");
      expect(schedule.isEnabled).toBe(true);

      await updateDirectoryConnection(connection({ enabled: false }), actorId);
      schedule = await prisma.jobSchedule.findUniqueOrThrow({
        where: { key: "directory-sync" },
      });
      expect(schedule.isEnabled).toBe(false);
      await updateDirectoryConnection(connection(), actorId);
    });

    it("validates required fields only when enabled, and the URL scheme", () => {
      expect(
        directoryConnectionSchema.safeParse(connection({ url: "" })).success,
      ).toBe(false);
      expect(
        directoryConnectionSchema.safeParse(connection({ url: "http://x" }))
          .success,
      ).toBe(false);
      expect(
        directoryConnectionSchema.safeParse(
          connection({
            enabled: false,
            url: "",
            bindDn: "",
            userBase: "",
            userFilter: "",
          }),
        ).success,
      ).toBe(true);
      expect(
        directoryConnectionSchema.safeParse({ ...connection(), extra: 1 })
          .success,
      ).toBe(false);
    });
  });

  describe("connection test", () => {
    it("reports what a sync would read", async () => {
      const result = await testDirectoryConnection();
      expect(result.ok).toBe(true);
      expect(result.users).toBe(3); // carol has no mail and is skipped
      expect(result.groups).toBe(2);
      expect(result.warnings?.join(" ")).toContain("carol");
    });

    it("explains a wrong service-account password using the unsaved form values", async () => {
      const result = await testDirectoryConnection(
        connection({ bindPassword: "nope" }),
      );
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(/kimlik bilgileri/);
    });

    it("explains an unreachable server", async () => {
      const result = await testDirectoryConnection(
        connection({ url: "ldap://127.0.0.1:1" }),
      );
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(/bağlanılamadı/);
    });

    it("refuses an unencrypted connection unless explicitly allowed", async () => {
      config.ALLOW_INSECURE_LDAP = false;
      try {
        const result = await testDirectoryConnection();
        expect(result.ok).toBe(false);
        expect(result.message).toMatch(/şifrelenmemiş/);
      } finally {
        config.ALLOW_INSECURE_LDAP = true;
      }
    });
  });

  describe("sync", () => {
    it("a dry run reports what would happen and changes nothing", async () => {
      const run = await runDirectorySync({
        dryRun: true,
        trigger: "manual",
        actorId,
      });
      expect(run.status).toBe("SUCCEEDED");
      expect(run.summary?.users.created).toBe(3);
      expect(await prisma.user.count({ where: { source: "DIRECTORY" } })).toBe(
        0,
      );
      expect(await prisma.group.count({ where: { source: "DIRECTORY" } })).toBe(
        0,
      );
    });

    it("imports users, departments, managers, groups and nested membership", async () => {
      const run = await runDirectorySync({
        dryRun: false,
        trigger: "manual",
        actorId,
      });
      expect(run.summary?.users.created).toBe(3);
      expect(run.summary?.groups.created).toBe(2);

      const alice = await prisma.user.findUniqueOrThrow({
        where: { email: "alice@example.org" },
        include: { department: true },
      });
      expect(alice).toMatchObject({
        source: "DIRECTORY",
        username: "alice",
        displayName: "Alice Yılmaz",
        status: "ACTIVE",
      });
      expect(alice.department?.name).toBe("Bilgi Güvenliği");
      expect(alice.externalId).toMatch(/^[0-9a-f-]{36}$/);

      const bob = await prisma.user.findUniqueOrThrow({
        where: { email: "bob@example.org" },
      });
      expect(bob.managerId).toBe(alice.id);

      const yoneticiler = await prisma.group.findFirstOrThrow({
        where: { name: "yoneticiler", source: "DIRECTORY" },
        include: { members: true },
      });
      // bob directly, alice through the nested "egitmenler" group
      expect(yoneticiler.members.map((m) => m.userId).sort()).toEqual(
        [alice.id, bob.id].sort(),
      );
      expect(
        await prisma.user.count({ where: { email: { contains: "carol" } } }),
      ).toBe(0);
    });

    it("is idempotent: a second run changes nothing", async () => {
      const run = await runDirectorySync({
        dryRun: false,
        trigger: "manual",
        actorId,
      });
      expect(run.summary?.users).toMatchObject({
        created: 0,
        updated: 0,
        deactivated: 0,
        unchanged: 3,
      });
      expect(run.summary?.groups).toMatchObject({
        created: 0,
        membershipsAdded: 0,
        membershipsRemoved: 0,
      });
    });

    it("picks up attribute changes and membership removal", async () => {
      const admin = await dir.admin();
      await admin.modify(`uid=bob,ou=people,${BASE}`, [
        new Change({
          operation: "replace",
          modification: new Attribute({ type: "title", values: ["Uzman"] }),
        }),
      ]);
      await admin.modify(`cn=yoneticiler,ou=groups,${BASE}`, [
        new Change({
          operation: "delete",
          modification: new Attribute({
            type: "member",
            values: [`uid=bob,ou=people,${BASE}`],
          }),
        }),
      ]);
      await admin.unbind();

      const run = await runDirectorySync({
        dryRun: false,
        trigger: "manual",
        actorId,
      });
      expect(run.summary?.users.updated).toBe(1);
      expect(run.summary?.groups.membershipsRemoved).toBe(1);
      const bob = await prisma.user.findUniqueOrThrow({
        where: { email: "bob@example.org" },
      });
      expect(bob.jobTitle).toBe("Uzman");
      expect(
        await prisma.userGroup.count({
          where: { userId: bob.id, group: { name: "yoneticiler" } },
        }),
      ).toBe(0);
    });

    it("leaves a local group's members and a hand-granted role alone", async () => {
      const local = await prisma.group.create({
        data: { key: `local-${randomUUID()}`, name: "Yerel grup" },
      });
      const alice = await prisma.user.findUniqueOrThrow({
        where: { email: "alice@example.org" },
      });
      await prisma.userGroup.create({
        data: { userId: alice.id, groupId: local.id },
      });
      const role = await prisma.role.findUniqueOrThrow({
        where: { key: "INSTRUCTOR" },
      });
      await prisma.userRole.create({
        data: { userId: alice.id, roleId: role.id },
      });

      await runDirectorySync({ dryRun: false, trigger: "manual", actorId });

      expect(
        await prisma.userGroup.count({ where: { groupId: local.id } }),
      ).toBe(1);
      expect(
        await prisma.userRole.count({
          where: { userId: alice.id, roleId: role.id },
        }),
      ).toBe(1);
      await prisma.group.delete({ where: { id: local.id } });
    });

    it("switches off a user who left the directory, ends their sessions, and only a sync switches them back on", async () => {
      const dave = await prisma.user.findUniqueOrThrow({
        where: { email: "dave@example.org" },
      });
      const { cookieValue } = await createSession({
        userId: dave.id,
        authProvider: "LDAP",
      });
      expect(cookieValue).toBeTruthy();

      const admin = await dir.admin();
      const entry = `uid=dave,ou=people,${BASE}`;
      await admin.del(entry);

      const run = await runDirectorySync({
        dryRun: false,
        trigger: "manual",
        actorId,
      });
      expect(run.summary?.users.deactivated).toBe(1);
      const off = await prisma.user.findUniqueOrThrow({
        where: { id: dave.id },
      });
      expect(off.status).toBe("DISABLED");
      expect(off.directoryDeactivatedAt).not.toBeNull();
      expect(
        await prisma.session.count({
          where: { userId: dave.id, revokedAt: null },
        }),
      ).toBe(0);

      // A disabled account that sync did NOT disable must stay disabled.
      const bob = await prisma.user.findUniqueOrThrow({
        where: { email: "bob@example.org" },
      });
      await prisma.user.update({
        where: { id: bob.id },
        data: { status: "DISABLED" },
      });

      await admin.add(entry, {
        objectClass: ["inetOrgPerson"],
        uid: "dave",
        cn: "Dave Çelik",
        givenName: "Dave",
        sn: "Çelik",
        mail: "dave@example.org",
        departmentNumber: "Satış",
      });
      await admin.unbind();

      const again = await runDirectorySync({
        dryRun: false,
        trigger: "manual",
        actorId,
      });
      expect(again.summary?.users.reactivated).toBe(1);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: dave.id } }))
          .status,
      ).toBe("ACTIVE");
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: bob.id } })).status,
      ).toBe("DISABLED");
      await prisma.user.update({
        where: { id: bob.id },
        data: { status: "ACTIVE" },
      });
    });

    it("never takes over a local account that has a password, but links one without", async () => {
      const admin = await dir.admin();
      await admin.add(`uid=erin,ou=people,${BASE}`, {
        objectClass: ["inetOrgPerson"],
        uid: "erin",
        cn: "Erin Test",
        sn: "Test",
        mail: "erin-local@example.org",
      });
      await admin.add(`uid=frank,ou=people,${BASE}`, {
        objectClass: ["inetOrgPerson"],
        uid: "frank",
        cn: "Frank Test",
        sn: "Test",
        mail: "frank-saml@example.org",
      });
      await admin.unbind();

      const local = await prisma.user.create({
        data: {
          email: "erin-local@example.org",
          displayName: "Local Erin",
          firstName: "Erin",
          lastName: "L",
          authProvider: "LOCAL",
          passwordHash: "argon2id$fake$hash$for$testing",
        },
      });
      const saml = await prisma.user.create({
        data: {
          email: "frank-saml@example.org",
          displayName: "Frank",
          firstName: "Frank",
          lastName: "S",
          authProvider: "SAML",
        },
      });

      const run = await runDirectorySync({
        dryRun: false,
        trigger: "manual",
        actorId,
      });
      expect(run.summary?.warnings.join(" ")).toContain(
        "erin-local@example.org",
      );
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: local.id } }))
          .source,
      ).toBe("LOCAL");

      const linked = await prisma.user.findUniqueOrThrow({
        where: { id: saml.id },
      });
      expect(linked.source).toBe("DIRECTORY");
      expect(linked.externalId).toBeTruthy();
      expect(linked.authProvider).toBe("SAML");
      expect(run.summary?.users.linked).toBe(1);
      await prisma.user.deleteMany({
        where: { id: { in: [local.id, saml.id] } },
      });
    });

    it("aborts instead of switching off most of the company when the directory result collapses", async () => {
      // Fabricate ten more known directory users, then point the sync at a filter that matches nobody.
      const fakes = Array.from({ length: 12 }, (_, i) => ({
        email: `ghost-${i}-${randomUUID()}@example.org`,
        displayName: `Ghost ${i}`,
        firstName: "Ghost",
        lastName: `${i}`,
        authProvider: "LDAP" as const,
        source: "DIRECTORY" as const,
        externalId: randomUUID(),
      }));
      await prisma.user.createMany({ data: fakes });
      await updateDirectoryConnection(
        connection({ userFilter: "(uid=nobody-matches-this)" }),
        actorId,
      );

      await expect(
        runDirectorySync({ dryRun: false, trigger: "manual", actorId }),
      ).rejects.toBeInstanceOf(SyncSafetyError);
      expect(
        await prisma.user.count({
          where: { source: "DIRECTORY", status: "DISABLED" },
        }),
      ).toBe(0);
      const failed = await prisma.directorySyncRun.findFirstOrThrow({
        orderBy: { startedAt: "desc" },
      });
      expect(failed.status).toBe("FAILED");
      expect(failed.error).toContain("Güvenlik durdurması");

      await prisma.user.deleteMany({
        where: { externalId: { in: fakes.map((f) => f.externalId) } },
      });
      await updateDirectoryConnection(connection(), actorId);
    });

    it("switches off a group that left the directory and keeps its history row", async () => {
      const admin = await dir.admin();
      await admin.del(`cn=egitmenler,ou=groups,${BASE}`);
      await admin.unbind();
      const run = await runDirectorySync({
        dryRun: false,
        trigger: "manual",
        actorId,
      });
      expect(run.summary?.groups.deactivated).toBe(1);
      const group = await prisma.group.findFirstOrThrow({
        where: { name: "egitmenler" },
      });
      expect(group.isActive).toBe(false);
    });
  });
});
