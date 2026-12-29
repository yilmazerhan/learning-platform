import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { ConflictError, NotReadyError } from "@/server/http/handler";
import {
  ForbiddenError,
  loadAuthorizedUser,
  type PermissionKey,
} from "@/modules/authorization";
import {
  addGroupMember,
  adminResetPassword,
  applyGroupRoles,
  assignRole,
  createGroup,
  createRole,
  createUser,
  getUserDetail,
  listGroups,
  removeGroupMember,
  removeRole,
  setGroupRoles,
  setUserEnabled,
  updateRolePermissions,
  updateUser,
} from "@/modules/administration";
import { assertRoleEditHolderRemains } from "@/modules/administration/role-edit-guard";
import { runReport } from "@/modules/reports";
import { putSubtitle } from "@/modules/media";
import { verifyCertificate } from "@/modules/certificates";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { cleanup, person, publishedCourse } from "../support/courses";

/**
 * Security review: "you cannot grant what you do not hold" (C-1, C-2),
 * the last ROLE_EDIT holder and the immutable ADMIN role (C-9), subtitles of
 * locked versions (C-10), and the data every signed-in user could read (L-12).
 */

const userIds: string[] = [];
const groupIds: string[] = [];
const roleIds: string[] = [];
const certificateIds: string[] = [];

let admin: Awaited<ReturnType<typeof person>>;

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  admin = await person("ADMIN");
});

afterAll(async () => {
  await prisma.certificate.deleteMany({
    where: { id: { in: certificateIds } },
  });
  await cleanup();
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.group.deleteMany({ where: { id: { in: groupIds } } });
  await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
  await prisma.$disconnect();
});

async function newUser(name: string) {
  const user = await prisma.user.create({
    data: {
      email: `sec-${randomUUID()}@editortest.local`,
      displayName: name,
      firstName: name,
      lastName: "Sec",
      authProvider: "LOCAL",
      passwordHash: "argon2id$fake$hash$for$testing",
    },
  });
  userIds.push(user.id);
  return user;
}

/** A person whose only access is a custom role with exactly these permissions. */
async function actorWith(...permissionKeys: PermissionKey[]) {
  const role = await createRole(
    {
      key: `SEC_${randomUUID().slice(0, 8).toUpperCase()}`,
      name: "Security test role",
      permissionKeys,
    },
    admin.user.id,
  );
  roleIds.push(role.id);
  const user = await newUser("Limited");
  await prisma.userRole.create({
    data: { userId: user.id, roleId: role.id },
  });
  return { user, role };
}

async function adminUser(name: string) {
  const user = await newUser(name);
  const role = await prisma.role.findUniqueOrThrow({ where: { key: "ADMIN" } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  return user;
}

async function localGroup(roleKeys: string[] = []) {
  const group = await createGroup(
    { key: `sec-${randomUUID()}`, name: "Sec group", isActive: true },
    admin.user.id,
  );
  groupIds.push(group.id);
  if (roleKeys.length) await setGroupRoles(group.id, roleKeys, admin.user.id);
  return group;
}

describe("C-1: USER_EDIT cannot hand out or take over access", () => {
  it("refuses to grant ADMIN, to self or to others, without ROLE_EDIT", async () => {
    const { user: actor } = await actorWith("USER_VIEW", "USER_EDIT");
    const other = await newUser("Other");
    await expect(
      assignRole(actor.id, "ADMIN", actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignRole(other.id, "ADMIN", actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await getUserDetail(other.id)).roleKeys).toEqual([]);
  });

  it("refuses createUser with roleKeys the creator may not grant, and creates nothing", async () => {
    const { user: actor } = await actorWith("USER_VIEW", "USER_EDIT");
    const email = `sec-new-${randomUUID()}@editortest.local`;
    await expect(
      createUser(
        {
          email,
          displayName: "X",
          firstName: "X",
          lastName: "Y",
          roleKeys: ["ADMIN"],
        },
        actor.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await prisma.user.count({ where: { email } })).toBe(0);

    const plain = await createUser(
      {
        email: `sec-plain-${randomUUID()}@editortest.local`,
        displayName: "Plain",
        firstName: "P",
        lastName: "Q",
        roleKeys: [],
      },
      actor.id,
    );
    userIds.push(plain.id);
  });

  it("with ROLE_EDIT a person grants only roles whose permissions they hold, never to themselves", async () => {
    const { user: actor } = await actorWith(
      "ROLE_EDIT",
      "USER_VIEW",
      "GROUP_VIEW",
    );
    const { role: small } = await actorWith("USER_VIEW");
    const target = await newUser("Target");
    // Beyond the actor's own permissions.
    await expect(
      assignRole(target.id, "INSTRUCTOR", actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignRole(target.id, "ADMIN", actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // Within them.
    const granted = await assignRole(target.id, small.key, actor.id);
    expect(granted.roleKeys).toContain(small.key);
    // Not to themselves, even a subset.
    await expect(
      assignRole(actor.id, small.key, actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("removing a role also needs ROLE_EDIT and the role's permissions", async () => {
    const { user: actor } = await actorWith("USER_VIEW", "USER_EDIT");
    const victim = await adminUser("Victim Admin");
    await expect(
      removeRole(victim.id, "ADMIN", actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const { user: roleEditor } = await actorWith("ROLE_EDIT", "USER_VIEW");
    await expect(
      removeRole(victim.id, "ADMIN", roleEditor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await getUserDetail(victim.id)).roleKeys).toContain("ADMIN");
  });

  it("password reset, e-mail change and disabling are refused on a person who holds more than the actor", async () => {
    const { user: actor } = await actorWith("USER_VIEW", "USER_EDIT");
    const victim = await adminUser("Takeover Victim");
    const before = await prisma.user.findUniqueOrThrow({
      where: { id: victim.id },
    });
    await expect(
      adminResetPassword(victim.id, "Sup3rS3cur3Pass!!", actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      updateUser(
        victim.id,
        { email: `taken-${randomUUID()}@editortest.local` },
        actor.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      setUserEnabled(victim.id, false, actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: victim.id },
    });
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.email).toBe(before.email);
    expect(after.status).toBe("ACTIVE");

    // An ordinary person (no permissions of their own) is still manageable.
    const ordinary = await newUser("Ordinary");
    await adminResetPassword(ordinary.id, "Sup3rS3cur3Pass!!", actor.id);
  });

  it("a role cannot be given permissions its editor does not hold", async () => {
    const { user: actor, role } = await actorWith("ROLE_EDIT", "USER_VIEW");
    await expect(
      createRole(
        {
          key: `SEC_${randomUUID().slice(0, 8).toUpperCase()}`,
          name: "Escalation",
          permissionKeys: ["USER_VIEW", "SETTINGS_EDIT"],
        },
        actor.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      updateRolePermissions(
        role.id,
        ["ROLE_EDIT", "USER_VIEW", "SETTINGS_EDIT"],
        actor.id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("C-2: GROUP_EDIT cannot join a role-bearing group", () => {
  it("refuses to add self to a group that carries ADMIN, and allows plain groups", async () => {
    const { user: actor } = await actorWith("GROUP_VIEW", "GROUP_EDIT");
    const privileged = await localGroup(["ADMIN"]);
    await expect(
      addGroupMember(privileged.id, actor.id, actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      await prisma.userGroup.count({
        where: { groupId: privileged.id, userId: actor.id },
      }),
    ).toBe(0);
    expect(
      (await loadAuthorizedUser(actor.id)).permissions.has("ROLE_EDIT"),
    ).toBe(false);

    const plain = await localGroup();
    await addGroupMember(plain.id, actor.id, actor.id);
  });

  it("setGroupRoles and applyGroupRoles obey the same rule", async () => {
    const { user: actor } = await actorWith("ROLE_EDIT", "GROUP_EDIT");
    const plain = await localGroup();
    await expect(
      setGroupRoles(plain.id, ["ADMIN"], actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const privileged = await localGroup(["ADMIN"]);
    await expect(
      applyGroupRoles(privileged.id, "MISSING_ONLY", actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    // Taking the role off a group is judged the same way.
    await expect(
      setGroupRoles(privileged.id, [], actor.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("applyGroupRoles leaves the person asking alone in both modes", () => {
  it("MISSING_ONLY gives the roles to the other members, not to the actor", async () => {
    // The actor's access comes from the group only: they have no role of their own.
    const role = await createRole(
      {
        key: `SEC_${randomUUID().slice(0, 8).toUpperCase()}`,
        name: "Group-only access",
        permissionKeys: ["ROLE_EDIT", "GROUP_EDIT"],
      },
      admin.user.id,
    );
    roleIds.push(role.id);
    const group = await localGroup([role.key]);
    const actor = await newUser("Actor via group");
    const other = await newUser("Other member");
    await addGroupMember(group.id, actor.id, admin.user.id);
    await addGroupMember(group.id, other.id, admin.user.id);

    const result = await applyGroupRoles(group.id, "MISSING_ONLY", actor.id);

    expect(result).toMatchObject({ changed: 1, protectedMembers: 1 });
    expect((await getUserDetail(other.id)).roleKeys).toEqual([role.key]);
    expect((await getUserDetail(actor.id)).roleKeys).toEqual([]);
  });
});

describe("C-9: the ADMIN role and the last ROLE_EDIT holder", () => {
  it("does not let the system ADMIN role's permissions change", async () => {
    const adminRole = await prisma.role.findUniqueOrThrow({
      where: { key: "ADMIN" },
      include: { permissions: true },
    });
    await expect(
      updateRolePermissions(adminRole.id, [], admin.user.id),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(
      await prisma.rolePermission.count({ where: { roleId: adminRole.id } }),
    ).toBe(adminRole.permissions.length);
  });

  it("removing or disabling an administrator works while another holder remains", async () => {
    const second = await adminUser("Second Admin");
    await setUserEnabled(second.id, false, admin.user.id);
    await setUserEnabled(second.id, true, admin.user.id);
    await removeRole(second.id, "ADMIN", admin.user.id);
    expect((await getUserDetail(second.id)).roleKeys).not.toContain("ADMIN");
  });

  it("the guard counts only active, non-deleted holders, through roles, groups and ADMIN", async () => {
    class Rollback extends Error {}
    const outcome: string[] = [];
    await prisma
      .$transaction(async (tx) => {
        // Nobody else can manage roles in this (rolled back) world.
        await tx.user.updateMany({
          where: { status: "ACTIVE" },
          data: { status: "DISABLED" },
        });
        const refused = await assertRoleEditHolderRemains(tx).then(
          () => "passed",
          (e: unknown) => (e instanceof ConflictError ? "refused" : "error"),
        );
        outcome.push(`nobody:${refused}`);

        const adminRole = await tx.role.findUniqueOrThrow({
          where: { key: "ADMIN" },
        });
        const holder = await tx.user.create({
          data: {
            email: `sec-guard-${randomUUID()}@editortest.local`,
            displayName: "Guard",
            firstName: "G",
            lastName: "G",
            authProvider: "LOCAL",
            status: "ACTIVE",
          },
        });
        const group = await tx.group.create({
          data: { key: `sec-guard-${randomUUID()}`, name: "Guard group" },
        });
        await tx.groupRole.create({
          data: { groupId: group.id, roleId: adminRole.id },
        });
        await tx.userGroup.create({
          data: { groupId: group.id, userId: holder.id },
        });
        await assertRoleEditHolderRemains(tx);
        outcome.push("group-holder:passed");

        await tx.user.update({
          where: { id: holder.id },
          data: { status: "DISABLED" },
        });
        outcome.push(
          `disabled:${await assertRoleEditHolderRemains(tx).then(
            () => "passed",
            () => "refused",
          )}`,
        );
        await tx.user.update({
          where: { id: holder.id },
          data: { status: "ACTIVE", deletedAt: new Date() },
        });
        outcome.push(
          `deleted:${await assertRoleEditHolderRemains(tx).then(
            () => "passed",
            () => "refused",
          )}`,
        );
        throw new Rollback();
      })
      .catch((e: unknown) => {
        if (!(e instanceof Rollback)) throw e;
      });
    expect(outcome).toEqual([
      "nobody:refused",
      "group-holder:passed",
      "disabled:refused",
      "deleted:refused",
    ]);
  });

  it("taking the last member out of a ROLE_EDIT-bearing group is guarded by the same check", async () => {
    // With other administrators present the removal goes through.
    const group = await localGroup(["ADMIN"]);
    const member = await newUser("Group Admin");
    await addGroupMember(group.id, member.id, admin.user.id);
    await removeGroupMember(group.id, member.id, admin.user.id);
    expect(await prisma.userGroup.count({ where: { groupId: group.id } })).toBe(
      0,
    );
  });
});

describe("C-10: subtitles of a published course", () => {
  it("cannot be replaced while a published version uses the video", async () => {
    const teacher = await person("INSTRUCTOR");
    const course = await publishedCourse(teacher.authz, "Altyazı kilidi");
    await expect(
      putSubtitle(teacher.authz, course.videoId, {
        language: "tr",
        label: "Türkçe",
        content: Buffer.from("WEBVTT\n\n00:00.000 --> 00:01.000\nMerhaba\n"),
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(
      await prisma.subtitle.count({ where: { videoId: course.videoId } }),
    ).toBe(0);
  });
});

describe("L-12: what any signed-in person could read", () => {
  it("group listings hide the carried roles from people who cannot look at roles", async () => {
    const group = await localGroup(["ADMIN"]);
    const { user: viewer } = await actorWith("GROUP_VIEW");
    const seen = (await listGroups(await loadAuthorizedUser(viewer.id))).find(
      (g) => g.id === group.id,
    );
    expect(seen?.roleKeys).toEqual([]);
    const full = (await listGroups(admin.authz)).find((g) => g.id === group.id);
    expect(full?.roleKeys).toEqual(["ADMIN"]);
  });

  it("the public certificate check never carries the revocation reason", async () => {
    const teacher = await person("INSTRUCTOR");
    const learner = await person("PARTICIPANT");
    const course = await publishedCourse(teacher.authz, "Sertifika gizliliği");
    const enrollment = await prisma.enrollment.create({
      data: {
        userId: learner.user.id,
        courseId: course.id,
        versionId: course.version.id,
        source: "SELF",
        status: "COMPLETED",
      },
    });
    const cert = await prisma.certificate.create({
      data: {
        enrollmentId: enrollment.id,
        userId: learner.user.id,
        courseId: course.id,
        versionId: course.version.id,
        number: `SRT-TEST-${randomUUID().slice(0, 4).toUpperCase()}`,
        recipientName: "Ad Soyad",
        courseTitle: "Kurs",
        revokedAt: new Date(),
        revokeReason: "Çok gizli neden",
      },
    });
    certificateIds.push(cert.id);
    const dto = await verifyCertificate(cert.number);
    expect(dto.valid).toBe(false);
    expect(JSON.stringify(dto)).not.toContain("gizli");
    expect(dto).not.toHaveProperty("revokeReason");
  });
});

describe("reports status filter", () => {
  it("an unknown status is a validation error, not a server error", async () => {
    await expect(
      runReport(admin.authz, "progress", { status: "BOGUS" }, "json"),
    ).rejects.toBeInstanceOf(NotReadyError);
    const ok = await runReport(
      admin.authz,
      "progress",
      { status: "COMPLETED" },
      "json",
    );
    expect(ok.type).toBe("progress");
  });
});
