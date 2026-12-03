// @vitest-environment node
import { randomUUID } from "node:crypto";
import { Attribute, Change } from "ldapts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  LDAP_PRESET,
  runDirectorySync,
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

function connection(): DirectoryConnectionInput {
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
  };
}

const EXTRA_EMAILS = [
  "victim-saml@example.org",
  "victim-role@example.org",
  "gone-role@example.org",
];

async function wipe() {
  await prisma.user.deleteMany({
    where: {
      OR: [{ source: "DIRECTORY" }, { email: { in: EXTRA_EMAILS } }],
    },
  });
  await prisma.group.deleteMany({ where: { source: "DIRECTORY" } });
  await prisma.department.deleteMany({
    where: { key: { in: ["bilgi-guvenligi", "satis"] } },
  });
}

const sync = () =>
  runDirectorySync({ dryRun: false, trigger: "manual", actorId });

async function addPerson(uid: string, mail: string) {
  const admin = await dir.admin();
  await admin.add(`uid=${uid},ou=people,${BASE}`, {
    objectClass: ["inetOrgPerson"],
    uid,
    cn: `${uid} Test`,
    sn: "Test",
    mail,
  });
  await admin.unbind();
}

async function nonBaselineRoleId(): Promise<string> {
  const role = await prisma.role.findFirstOrThrow({
    where: { key: { not: "PARTICIPANT" } },
  });
  return role.id;
}

describe.skipIf(!slapdAvailable)("fix2: directory sync hardening", () => {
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
    await wipe();
    await updateDirectoryConnection(connection(), actorId);
  });

  afterAll(async () => {
    await wipe();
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

  it("LOGIC-3: never links a SAML-bound or privileged account by e-mail alone", async () => {
    await addPerson("vsaml", "victim-saml@example.org");
    await addPerson("vrole", "victim-role@example.org");
    const samlBound = await prisma.user.create({
      data: {
        email: "victim-saml@example.org",
        displayName: "Victim Saml",
        firstName: "V",
        lastName: "S",
        authProvider: "SAML",
        externalIdentityId: "entra-object-id-1",
      },
    });
    const privileged = await prisma.user.create({
      data: {
        email: "victim-role@example.org",
        displayName: "Victim Role",
        firstName: "V",
        lastName: "R",
        authProvider: "SAML",
      },
    });
    await prisma.userRole.create({
      data: { userId: privileged.id, roleId: await nonBaselineRoleId() },
    });

    const run = await sync();
    const warnings = run.summary?.warnings.join("\n") ?? "";
    expect(warnings).toContain("victim-saml@example.org");
    expect(warnings).toContain("victim-role@example.org");
    for (const id of [samlBound.id, privileged.id]) {
      const row = await prisma.user.findUniqueOrThrow({ where: { id } });
      expect(row.externalId).toBeNull();
      expect(row.source).not.toBe("DIRECTORY");
    }
    expect(run.summary?.users.linked).toBe(0);
  });

  it("LOGIC-3: a departed directory account that holds roles is not handed to a new directory id", async () => {
    await addPerson("grole", "gone-role@example.org");
    await sync();
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: "gone-role@example.org" },
    });
    await prisma.userRole.create({
      data: { userId: user.id, roleId: await nonBaselineRoleId() },
    });
    const admin = await dir.admin();
    await admin.del(`uid=grole,ou=people,${BASE}`);
    await admin.unbind();
    await sync();
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .directoryDeactivatedAt,
    ).not.toBeNull();

    // Same mail, new immutable id: not the same proven identity.
    await addPerson("grole2", "gone-role@example.org");
    const run = await sync();
    expect(run.summary?.warnings.join("\n")).toContain("gone-role@example.org");
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.status).toBe("DISABLED");
    expect(after.username).not.toBe("grole2");
  });

  it("LOGIC-4: a colliding e-mail is skipped with a warning and leavers are still switched off", async () => {
    const [alice, bob, dave] = await Promise.all(
      ["alice", "bob", "dave"].map((u) =>
        prisma.user.findUniqueOrThrow({
          where: { email: `${u}@example.org` },
        }),
      ),
    );
    const admin = await dir.admin();
    await admin.modify(`uid=bob,ou=people,${BASE}`, [
      new Change({
        operation: "replace",
        modification: new Attribute({
          type: "mail",
          values: ["alice@example.org"],
        }),
      }),
    ]);
    await admin.del(`uid=dave,ou=people,${BASE}`);
    await admin.unbind();

    const run = await sync();
    expect(run.status).not.toBe("FAILED");
    expect(run.summary?.users.deactivated).toBe(1);
    expect(run.summary?.warnings.join("\n")).toContain("alice@example.org");
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: dave.id } })).status,
    ).toBe("DISABLED");
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: bob.id } })).email,
    ).toBe("bob@example.org");
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: alice.id } })).email,
    ).toBe("alice@example.org");
  });

  it("LOGIC-2: a group that left the directory loses its memberships, keeps its role grants, and is refilled when it returns", async () => {
    const group = await prisma.group.findFirstOrThrow({
      where: { source: "DIRECTORY", name: "egitmenler" },
    });
    const roleId = await nonBaselineRoleId();
    await prisma.groupRole.create({ data: { groupId: group.id, roleId } });
    expect(
      await prisma.userGroup.count({ where: { groupId: group.id } }),
    ).toBeGreaterThan(0);

    // Moving the group out of the sync filter keeps its entryUUID, so the
    // same row can come back later (unlike deleting and re-creating it).
    await updateDirectoryConnection(
      { ...connection(), groupFilter: "(cn=yoneticiler)" },
      actorId,
    );
    const run = await sync();
    expect(run.summary?.groups.deactivated).toBe(1);
    expect(run.summary?.groups.membershipsRemoved).toBeGreaterThan(0);
    const off = await prisma.group.findUniqueOrThrow({
      where: { id: group.id },
    });
    expect(off.isActive).toBe(false);
    expect(await prisma.userGroup.count({ where: { groupId: group.id } })).toBe(
      0,
    );
    expect(await prisma.groupRole.count({ where: { groupId: group.id } })).toBe(
      1,
    );

    await updateDirectoryConnection(connection(), actorId);
    await sync();
    const back = await prisma.group.findUniqueOrThrow({
      where: { id: group.id },
    });
    expect(back.isActive).toBe(true);
    expect(await prisma.userGroup.count({ where: { groupId: group.id } })).toBe(
      1,
    );
    expect(await prisma.groupRole.count({ where: { groupId: group.id } })).toBe(
      1,
    );
  });
});
