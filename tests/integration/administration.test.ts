import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  ConflictError,
  ProviderMismatchError,
  PasswordPolicyError,
} from "@/server/http/handler";
import {
  createUser,
  updateUser,
  getUserDetail,
  listUsers,
  setUserEnabled,
  assignRole,
  removeRole,
  adminResetPassword,
  listUserSessions,
  revokeAllSessionsForUser,
  listRoles,
  updateRolePermissions,
  createRole,
  listGroups,
  createGroup,
  updateGroup,
  addGroupMember,
  setGroupRoles,
  previewGroupRoleApplication,
  applyGroupRoles,
  removeGroupMember,
  listGroupMembers,
  listDepartments,
  createDepartment,
  updateDepartment,
} from "@/modules/administration";
import { loadAuthorizedUser } from "@/modules/authorization";
import {
  generateSessionSecret,
  hashSecret,
} from "@/modules/auth/session/cookie";

/**
 * Phase 21 — administration. Exit criterion (IMPLEMENTATION_PLAN.md): an
 * administrator can run the system without touching the database; Entra
 * users show no password affordance anywhere.
 */

const createdUserIds: string[] = [];
const createdDepartmentIds: string[] = [];
const createdGroupIds: string[] = [];
const createdRoleIds: string[] = [];

afterAll(async () => {
  if (createdUserIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  if (createdGroupIds.length) {
    await prisma.group.deleteMany({ where: { id: { in: createdGroupIds } } });
  }
  if (createdRoleIds.length) {
    await prisma.role.deleteMany({ where: { id: { in: createdRoleIds } } });
  }
  if (createdDepartmentIds.length) {
    await prisma.department.deleteMany({
      where: { id: { in: createdDepartmentIds } },
    });
  }
  await prisma.$disconnect();
});

async function createActor(displayName: string) {
  const user = await prisma.user.create({
    data: {
      email: `admin-actor-${randomUUID()}@editortest.local`,
      displayName,
      firstName: displayName,
      lastName: "Test",
      authProvider: "LOCAL",
      passwordHash: "argon2id$fake$hash$for$testing",
    },
  });
  createdUserIds.push(user.id);
  return user;
}

/** An administrator: granting roles, resetting passwords etc. now need real permissions. */
async function createAdminActor(displayName: string) {
  const user = await createActor(displayName);
  const admin = await prisma.role.findUniqueOrThrow({
    where: { key: "ADMIN" },
  });
  await prisma.userRole.create({ data: { userId: user.id, roleId: admin.id } });
  return user;
}

describe("Users", () => {
  it("creates a PENDING LOCAL user, queues a reset email, and no password affordance applies to an Entra user", async () => {
    const actor = await createAdminActor("Admin Actor Users");
    const created = await createUser(
      {
        email: `new-hire-${randomUUID()}@editortest.local`,
        displayName: "New Hire",
        firstName: "New",
        lastName: "Hire",
        roleKeys: ["PARTICIPANT"],
      },
      actor.id,
    );
    createdUserIds.push(created.id);
    expect(created.status).toBe("PENDING");
    expect(created.authProvider).toBe("LOCAL");
    expect(created.roleKeys).toContain("PARTICIPANT");

    const log = await prisma.emailLog.findFirst({
      where: { templateKey: "password_reset", toAddress: created.email },
    });
    expect(log).not.toBeNull();

    const entraUser = await prisma.user.create({
      data: {
        email: `entra-${randomUUID()}@editortest.local`,
        displayName: "Entra User",
        firstName: "Entra",
        lastName: "User",
        authProvider: "SAML",
        externalIdentityId: randomUUID(),
      },
    });
    createdUserIds.push(entraUser.id);
    await expect(
      adminResetPassword(entraUser.id, "Sup3rS3cur3Pass!!", actor.id),
    ).rejects.toBeInstanceOf(ProviderMismatchError);
  });

  it("disabling a user revokes every active session; enabling restores nothing but the status", async () => {
    const actor = await createActor("Admin Actor Disable");
    const target = await createActor("Disable Target");
    const session = await prisma.session.create({
      data: {
        userId: target.id,
        tokenHash: hashSecret(generateSessionSecret()),
        authProvider: "LOCAL",
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });

    await setUserEnabled(target.id, false, actor.id);
    const revoked = await prisma.session.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(revoked.revokedAt).not.toBeNull();
    expect(revoked.revokedReason).toBe("USER_DISABLED");

    const disabled = await prisma.user.findUniqueOrThrow({
      where: { id: target.id },
    });
    expect(disabled.status).toBe("DISABLED");

    const reEnabled = await setUserEnabled(target.id, true, actor.id);
    expect(reEnabled.status).toBe("ACTIVE");
  });

  it("assigns and removes a role", async () => {
    const actor = await createAdminActor("Admin Actor Roles");
    const target = await createActor("Role Target");

    const assigned = await assignRole(target.id, "INSTRUCTOR", actor.id);
    expect(assigned.roleKeys).toContain("INSTRUCTOR");

    const removed = await removeRole(target.id, "INSTRUCTOR", actor.id);
    expect(removed.roleKeys).not.toContain("INSTRUCTOR");
  });

  it("revokes active sessions on a role change when SESSION_REVOKE_ON_ROLE_CHANGE is set — SECURITY.md's session-fixation control", async () => {
    const actor = await createAdminActor("Admin Actor Role Revoke");
    const target = await createActor("Role Revoke Target");
    const session = await prisma.session.create({
      data: {
        userId: target.id,
        tokenHash: hashSecret(generateSessionSecret()),
        authProvider: "LOCAL",
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });

    const original = config.SESSION_REVOKE_ON_ROLE_CHANGE;
    config.SESSION_REVOKE_ON_ROLE_CHANGE = true;
    try {
      await assignRole(target.id, "INSTRUCTOR", actor.id);
    } finally {
      config.SESSION_REVOKE_ON_ROLE_CHANGE = original;
    }

    const revoked = await prisma.session.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(revoked.revokedAt).not.toBeNull();
    expect(revoked.revokedReason).toBe("ROLE_CHANGED");
  });

  it("leaves sessions alone on a role change when SESSION_REVOKE_ON_ROLE_CHANGE is unset (the default)", async () => {
    const actor = await createAdminActor("Admin Actor Role No-Revoke");
    const target = await createActor("Role No-Revoke Target");
    const session = await prisma.session.create({
      data: {
        userId: target.id,
        tokenHash: hashSecret(generateSessionSecret()),
        authProvider: "LOCAL",
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });

    expect(config.SESSION_REVOKE_ON_ROLE_CHANGE).toBe(false);
    await assignRole(target.id, "INSTRUCTOR", actor.id);

    const stillActive = await prisma.session.findUniqueOrThrow({
      where: { id: session.id },
    });
    expect(stillActive.revokedAt).toBeNull();
  });

  it("resets a LOCAL user's password directly, forces a change, and revokes sessions", async () => {
    const actor = await createActor("Admin Actor Reset");
    const target = await createActor("Reset Target");
    await prisma.session.create({
      data: {
        userId: target.id,
        tokenHash: hashSecret(generateSessionSecret()),
        authProvider: "LOCAL",
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });

    await expect(
      adminResetPassword(target.id, "short", actor.id),
    ).rejects.toBeInstanceOf(PasswordPolicyError);

    await adminResetPassword(target.id, "Sup3rS3cur3Pass!!", actor.id);
    const updated = await prisma.user.findUniqueOrThrow({
      where: { id: target.id },
    });
    expect(updated.mustChangePassword).toBe(true);
    expect(updated.passwordHash).not.toBeNull();

    const sessions = await listUserSessions(target.id);
    expect(sessions).toHaveLength(0);
  });

  it("lists and revokes sessions for a user via the admin surface", async () => {
    const actor = await createActor("Admin Actor Sessions");
    const target = await createActor("Sessions Target");
    await prisma.session.create({
      data: {
        userId: target.id,
        tokenHash: hashSecret(generateSessionSecret()),
        authProvider: "LOCAL",
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });

    expect(await listUserSessions(target.id)).toHaveLength(1);
    await revokeAllSessionsForUser(target.id, actor.id);
    expect(await listUserSessions(target.id)).toHaveLength(0);
  });

  it("updateUser edits department/jobTitle", async () => {
    const actor = await createActor("Admin Actor Update");
    const target = await createActor("Update Target");
    const updated = await updateUser(
      target.id,
      { jobTitle: "Senior Tester" },
      actor.id,
    );
    expect(updated.jobTitle).toBe("Senior Tester");
  });

  it("updateUser changes a local user's email, normalised, and audits both addresses", async () => {
    const actor = await createActor("Admin Actor Email");
    const target = await createActor("Email Target");
    const next = `Renamed-${randomUUID()}@editortest.local`;
    const updated = await updateUser(
      target.id,
      { email: next.toLowerCase() },
      actor.id,
    );
    expect(updated.email).toBe(next.toLowerCase());
    const log = await prisma.auditLog.findFirst({
      where: { action: "USER_UPDATED", entityId: target.id },
      orderBy: { seq: "desc" },
    });
    expect(log?.metadata).toMatchObject({
      emailChangedFrom: target.email,
      emailChangedTo: next.toLowerCase(),
    });
  });

  it("updateUser refuses an email that another user already has, whatever its case", async () => {
    const actor = await createActor("Admin Actor Email Dup");
    const a = await createActor("Email Dup A");
    const b = await createActor("Email Dup B");
    await expect(
      updateUser(a.id, { email: b.email.toUpperCase() }, actor.id),
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await getUserDetail(a.id)).email).toBe(a.email);
  });

  it("updateUser leaves the email of an Entra ID user alone: sign-in would overwrite it", async () => {
    const actor = await createActor("Admin Actor Email Saml");
    const target = await createActor("Email Saml Target");
    await prisma.user.update({
      where: { id: target.id },
      data: { authProvider: "SAML", externalIdentityId: randomUUID() },
    });
    await expect(
      updateUser(
        target.id,
        { email: `x-${randomUUID()}@editortest.local` },
        actor.id,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("Applying a group's roles to its members", () => {
  async function setup() {
    const actor = await createAdminActor("Apply Actor");
    const none = await createActor("Apply No Role");
    const participant = await createActor("Apply Participant");
    await assignRole(participant.id, "PARTICIPANT", actor.id);
    const otherAdmin = await createActor("Apply Other Admin");
    await assignRole(otherAdmin.id, "ADMIN", actor.id);
    const group = await createGroup(
      { key: `apply-${randomUUID()}`, name: "Apply Group", isActive: true },
      actor.id,
    );
    createdGroupIds.push(group.id);
    for (const u of [actor, none, participant, otherAdmin])
      await addGroupMember(group.id, u.id, actor.id);
    const rolesOf = async (id: string) =>
      (await getUserDetail(id)).roleKeys.sort();
    return { actor, none, participant, otherAdmin, group, rolesOf };
  }

  it("refuses a group that has no role to apply", async () => {
    const { actor, group } = await setup();
    await expect(
      applyGroupRoles(group.id, "REPLACE", actor.id),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("previews who has roles and who is protected", async () => {
    const { actor, group } = await setup();
    await setGroupRoles(group.id, ["INSTRUCTOR"], actor.id);
    expect(await previewGroupRoleApplication(group.id, actor.id)).toEqual({
      roleKeys: ["INSTRUCTOR"],
      members: 4,
      withRoles: 3,
      withoutRoles: 1,
      protectedMembers: 2,
    });
  });

  it("MISSING_ONLY gives the roles only to members who have none", async () => {
    const { actor, group, none, participant, rolesOf } = await setup();
    await setGroupRoles(group.id, ["INSTRUCTOR"], actor.id);
    const result = await applyGroupRoles(group.id, "MISSING_ONLY", actor.id);
    expect(result).toMatchObject({
      changed: 1,
      unchanged: 2,
      protectedMembers: 1,
    });
    expect(await rolesOf(none.id)).toEqual(["INSTRUCTOR"]);
    expect(await rolesOf(participant.id)).toEqual(["PARTICIPANT"]);
  });

  it("REPLACE swaps members' own roles but never touches administrators or the actor", async () => {
    const { actor, group, none, participant, otherAdmin, rolesOf } =
      await setup();
    await setGroupRoles(group.id, ["INSTRUCTOR"], actor.id);
    const result = await applyGroupRoles(group.id, "REPLACE", actor.id);
    expect(result).toMatchObject({ changed: 2, protectedMembers: 2 });
    expect(await rolesOf(participant.id)).toEqual(["INSTRUCTOR"]);
    expect(await rolesOf(none.id)).toEqual(["INSTRUCTOR"]);
    expect(await rolesOf(otherAdmin.id)).toEqual(["ADMIN"]);
    expect(await rolesOf(actor.id)).toEqual(["ADMIN"]);
    // Running it again changes nothing.
    expect(await applyGroupRoles(group.id, "REPLACE", actor.id)).toMatchObject({
      changed: 0,
      unchanged: 2,
    });
  });

  it("writes an audit row per changed user and one for the group", async () => {
    const { actor, group, none } = await setup();
    await setGroupRoles(group.id, ["INSTRUCTOR"], actor.id);
    await applyGroupRoles(group.id, "MISSING_ONLY", actor.id);
    const perUser = await prisma.auditLog.findFirst({
      where: { action: "USER_ROLES_SET_BY_GROUP", entityId: none.id },
    });
    expect(perUser?.metadata).toMatchObject({
      before: [],
      after: ["INSTRUCTOR"],
    });
    expect(
      await prisma.auditLog.count({
        where: { action: "GROUP_ROLES_APPLIED", entityId: group.id },
      }),
    ).toBe(1);
  });

  it("users list their groups, and the user search also matches a group name", async () => {
    const { actor, none, group } = await setup();
    const detail = await getUserDetail(none.id);
    expect(detail.groups).toEqual([{ id: group.id, name: "Apply Group" }]);
    const ids = (
      await listUsers({ q: "apply group", page: 1, pageSize: 50 })
    ).items.map((u) => u.id);
    expect(ids).toContain(none.id);
    expect(ids).toContain(actor.id);
  });
});

describe("User search", () => {
  it("finds users by any word of name, email or username, ignoring case and Turkish accents", async () => {
    const tag = randomUUID().slice(0, 8);
    const user = await prisma.user.create({
      data: {
        email: `ozdemir-${tag}@editortest.local`,
        displayName: `Hilal Özdemir ${tag}`,
        firstName: "Hilal",
        lastName: "Özdemir",
        authProvider: "LOCAL",
        passwordHash: "argon2id$fake$hash$for$testing",
      },
    });
    createdUserIds.push(user.id);
    const find = async (q: string) =>
      (await listUsers({ q, page: 1, pageSize: 50 })).items.map((u) => u.id);

    expect(await find(`ozdemir ${tag}`)).toContain(user.id);
    expect(await find(`${tag} HİLAL`)).toContain(user.id);
    expect(await find(`ÖZDEMİR`)).toContain(user.id);
    expect(await find(`ozdemir-${tag}@editortest`)).toContain(user.id);
    expect(await find(`${tag} bulunmayan`)).not.toContain(user.id);
    // LIKE wildcards in the query are literal text, not patterns.
    expect(await find("%")).not.toContain(user.id);
    expect(await find("_")).not.toContain(user.id);
  });
});

describe("Roles and permissions", () => {
  it("lists seeded roles with their permission grants", async () => {
    const roles = await listRoles();
    const admin = roles.find((r) => r.key === "ADMIN");
    if (!admin) throw new Error("expected the seeded ADMIN role to exist");
    expect(admin.isSystem).toBe(true);
    expect(admin.permissionKeys.length).toBeGreaterThan(0);
  });

  it("creates a custom role and edits its permission grants", async () => {
    const actor = await createAdminActor("Admin Actor Role Create");
    const created = await createRole(
      {
        key: `CUSTOM_${randomUUID().slice(0, 8).toUpperCase()}`,
        name: "Custom Role",
        permissionKeys: ["USER_VIEW"],
      },
      actor.id,
    );
    createdRoleIds.push(created.id);
    expect(created.isSystem).toBe(false);
    expect(created.permissionKeys).toEqual(["USER_VIEW"]);

    const updated = await updateRolePermissions(
      created.id,
      ["USER_VIEW", "GROUP_VIEW"],
      actor.id,
    );
    expect(updated.permissionKeys.sort()).toEqual(
      ["GROUP_VIEW", "USER_VIEW"].sort(),
    );
  });
});

describe("Groups", () => {
  it("creates a group, adds and removes a member", async () => {
    const actor = await createActor("Admin Actor Groups");
    const member = await createActor("Group Member");

    const group = await createGroup(
      {
        key: `admin-group-${randomUUID()}`,
        name: "Admin Test Group",
        isActive: true,
      },
      actor.id,
    );
    createdGroupIds.push(group.id);
    expect(group.memberCount).toBe(0);

    await addGroupMember(group.id, member.id, actor.id);
    const members = await listGroupMembers(group.id);
    expect(members.map((m) => m.userId)).toContain(member.id);

    await removeGroupMember(group.id, member.id, actor.id);
    expect(await listGroupMembers(group.id)).toHaveLength(0);

    const updated = await updateGroup(group.id, { isActive: false }, actor.id);
    expect(updated.isActive).toBe(false);

    const all = await listGroups(await loadAuthorizedUser(actor.id));
    expect(all.map((g) => g.id)).toContain(group.id);
  });
});

describe("Departments", () => {
  it("creates and updates a department", async () => {
    const actor = await createActor("Admin Actor Departments");
    const manager = await createActor("Department Manager");

    const department = await createDepartment(
      {
        key: `admin-dept-${randomUUID()}`,
        name: "Admin Test Dept",
        isActive: true,
      },
      actor.id,
    );
    createdDepartmentIds.push(department.id);
    expect(department.managerId).toBeNull();

    const updated = await updateDepartment(
      department.id,
      { managerId: manager.id },
      actor.id,
    );
    expect(updated.managerId).toBe(manager.id);
    expect(updated.managerName).toBe(manager.displayName);

    const all = await listDepartments();
    expect(all.map((d) => d.id)).toContain(department.id);
  });
});
