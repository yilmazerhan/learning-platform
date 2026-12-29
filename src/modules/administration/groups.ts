/**
 * Group administration. Groups come in two kinds: LOCAL groups are fully
 * edited here; DIRECTORY groups are imported and owned by the directory
 * sync (name and members are read-only here), but a role can be granted to
 * either kind. A role granted to a group reaches every member.
 */
import { prisma } from "@/server/db";
import { NotFoundError, ConflictError } from "@/server/http/handler";
import { config } from "@/server/config";
import { revokeAllUserSessions } from "@/modules/auth/session";
import { writeAudit } from "@/modules/audit";
import {
  assertCanGrantRoles,
  loadAuthorizedUser,
  type AuthorizedUser,
} from "@/modules/authorization";
import {
  assertRoleEditHolderRemains,
  lockRoleEditGuard,
} from "./role-edit-guard";
import type { GroupInput, UpdateGroupInput } from "./validation";

export interface GroupDto {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isActive: boolean;
  memberCount: number;
  source: "LOCAL" | "DIRECTORY";
  roleKeys: string[];
}

export interface GroupMemberDto {
  userId: string;
  displayName: string;
  email: string;
}

function assertLocal(group: { source: string }) {
  if (group.source === "DIRECTORY") {
    throw new ConflictError(
      "Bu grup dizinden içe aktarılıyor; üyeleri ve adı yalnızca dizinde değiştirilebilir.",
    );
  }
}

async function toGroupDto(groupId: string): Promise<GroupDto> {
  const group = await prisma.group.findUniqueOrThrow({
    where: { id: groupId },
    include: {
      _count: { select: { members: true } },
      roles: { include: { role: { select: { key: true } } } },
    },
  });
  return {
    id: group.id,
    key: group.key,
    name: group.name,
    description: group.description,
    isActive: group.isActive,
    memberCount: group._count.members,
    source: group.source,
    roleKeys: group.roles.map((r) => r.role.key),
  };
}

/** Which roles a group carries is visible only to people who may look at roles. */
export async function listGroups(authz: AuthorizedUser): Promise<GroupDto[]> {
  const groups = await prisma.group.findMany({ orderBy: { name: "asc" } });
  const dtos = await Promise.all(groups.map((g) => toGroupDto(g.id)));
  const seesRoles =
    authz.permissions.has("ROLE_VIEW") || authz.permissions.has("ROLE_EDIT");
  return seesRoles ? dtos : dtos.map((g) => ({ ...g, roleKeys: [] }));
}

export async function createGroup(
  input: GroupInput,
  actorId: string,
): Promise<GroupDto> {
  const group = await prisma.$transaction(async (tx) => {
    const created = await tx.group.create({ data: input });
    await writeAudit(
      {
        actorId,
        action: "GROUP_CREATED",
        entityType: "Group",
        entityId: created.id,
      },
      tx,
    );
    return created;
  });
  return toGroupDto(group.id);
}

export async function updateGroup(
  id: string,
  input: UpdateGroupInput,
  actorId: string,
): Promise<GroupDto> {
  const existing = await prisma.group.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError();
  assertLocal(existing);

  await prisma.$transaction(async (tx) => {
    await tx.group.update({ where: { id }, data: input });
    await writeAudit(
      { actorId, action: "GROUP_UPDATED", entityType: "Group", entityId: id },
      tx,
    );
  });
  return toGroupDto(id);
}

export async function listGroupMembers(
  groupId: string,
): Promise<GroupMemberDto[]> {
  const memberships = await prisma.userGroup.findMany({
    where: { groupId },
    include: { user: { select: { id: true, displayName: true, email: true } } },
    orderBy: { user: { displayName: "asc" } },
  });
  return memberships.map((m) => ({
    userId: m.user.id,
    displayName: m.user.displayName,
    email: m.user.email,
  }));
}

export async function addGroupMember(
  groupId: string,
  userId: string,
  actorId: string,
): Promise<void> {
  const [group, user] = await Promise.all([
    prisma.group.findUnique({ where: { id: groupId } }),
    prisma.user.findUnique({ where: { id: userId } }),
  ]);
  if (!group || !user) throw new NotFoundError();
  assertLocal(group);
  // Members inherit the group's roles, so joining a role-bearing group is a grant.
  const carried = await groupRoleKeys(groupId);
  if (carried.length > 0) {
    await assertCanGrantRoles(await loadAuthorizedUser(actorId), carried);
  }

  await prisma.$transaction(async (tx) => {
    await tx.userGroup.upsert({
      where: { userId_groupId: { userId, groupId } },
      create: { userId, groupId },
      update: {},
    });
    await writeAudit(
      {
        actorId,
        action: "GROUP_MEMBER_ADDED",
        entityType: "Group",
        entityId: groupId,
        metadata: { userId },
      },
      tx,
    );
  });
}

export async function removeGroupMember(
  groupId: string,
  userId: string,
  actorId: string,
): Promise<void> {
  const group = await prisma.group.findUnique({ where: { id: groupId } });
  if (!group) throw new NotFoundError();
  assertLocal(group);
  await prisma.$transaction(async (tx) => {
    await lockRoleEditGuard(tx);
    await tx.userGroup.deleteMany({ where: { groupId, userId } });
    await writeAudit(
      {
        actorId,
        action: "GROUP_MEMBER_REMOVED",
        entityType: "Group",
        entityId: groupId,
        metadata: { userId },
      },
      tx,
    );
    await assertRoleEditHolderRemains(tx);
  });
}

/** Replaces the set of roles granted to a group (works for local and directory groups alike). */
export async function setGroupRoles(
  groupId: string,
  roleKeys: string[],
  actorId: string,
): Promise<GroupDto> {
  const group = await prisma.group.findUnique({ where: { id: groupId } });
  if (!group) throw new NotFoundError();
  const roles = await prisma.role.findMany({
    where: { key: { in: roleKeys } },
  });
  if (roles.length !== new Set(roleKeys).size)
    throw new NotFoundError("Rol bulunamadı.");
  // Adding or taking away a role is judged on the roles that actually change.
  const current = await groupRoleKeys(groupId);
  const changed = [
    ...roleKeys.filter((k) => !current.includes(k)),
    ...current.filter((k) => !roleKeys.includes(k)),
  ];
  await assertCanGrantRoles(await loadAuthorizedUser(actorId), changed);

  await prisma.$transaction(async (tx) => {
    await lockRoleEditGuard(tx);
    const before = await tx.groupRole.findMany({
      where: { groupId },
      select: { role: { select: { key: true } } },
    });
    await tx.groupRole.deleteMany({ where: { groupId } });
    if (roles.length) {
      await tx.groupRole.createMany({
        data: roles.map((r) => ({
          groupId,
          roleId: r.id,
          grantedById: actorId,
        })),
      });
    }
    await writeAudit(
      {
        actorId,
        action: "GROUP_ROLES_SET",
        entityType: "Group",
        entityId: groupId,
        metadata: { before: before.map((b) => b.role.key), after: roleKeys },
      },
      tx,
    );
    await assertRoleEditHolderRemains(tx);
  });
  return toGroupDto(groupId);
}

export type ApplyMode = "REPLACE" | "MISSING_ONLY";

export interface RoleApplicationPreviewDto {
  roleKeys: string[];
  members: number;
  /** Members who already have a role of their own. */
  withRoles: number;
  /** Members with no role of their own: the ones "missing only" gives the roles to. */
  withoutRoles: number;
  /** Members "replace" leaves alone: administrators (their access is never taken away here) and the person asking. */
  protectedMembers: number;
}

export interface RoleApplicationResultDto {
  mode: ApplyMode;
  roleKeys: string[];
  changed: number;
  unchanged: number;
  protectedMembers: number;
}

interface Member {
  id: string;
  roleKeys: string[];
}

async function loadMembers(groupId: string): Promise<Member[]> {
  const rows = await prisma.userGroup.findMany({
    where: { groupId },
    select: {
      user: {
        select: {
          id: true,
          roles: { select: { role: { select: { key: true } } } },
        },
      },
    },
  });
  return rows.map((r) => ({
    id: r.user.id,
    roleKeys: r.user.roles.map((x) => x.role.key),
  }));
}

/** An administrator keeps their access: bulk replacement never strips ADMIN, and never touches the person who asked for it. */
function isProtected(
  member: Member,
  groupRoleKeys: string[],
  actorId: string,
): boolean {
  return (
    member.id === actorId ||
    (member.roleKeys.includes("ADMIN") && !groupRoleKeys.includes("ADMIN"))
  );
}

async function groupRoleKeys(groupId: string): Promise<string[]> {
  const rows = await prisma.groupRole.findMany({
    where: { groupId },
    select: { role: { select: { key: true } } },
  });
  return rows.map((r) => r.role.key);
}

/** What applying the group's roles to its members would touch, so the dialog can show numbers before anyone chooses. */
export async function previewGroupRoleApplication(
  groupId: string,
  actorId: string,
): Promise<RoleApplicationPreviewDto> {
  const group = await prisma.group.findUnique({ where: { id: groupId } });
  if (!group) throw new NotFoundError();
  const [roleKeys, members] = await Promise.all([
    groupRoleKeys(groupId),
    loadMembers(groupId),
  ]);
  return {
    roleKeys,
    members: members.length,
    withRoles: members.filter((m) => m.roleKeys.length > 0).length,
    withoutRoles: members.filter((m) => m.roleKeys.length === 0).length,
    protectedMembers: members.filter((m) => isProtected(m, roleKeys, actorId))
      .length,
  };
}

/**
 * Gives the group's roles to its members as roles of their own (the group
 * grant itself keeps working too). REPLACE swaps every member's own roles for
 * the group's, except protected members; MISSING_ONLY only fills members who
 * have no role of their own. One transaction, one audit row per changed user.
 */
export async function applyGroupRoles(
  groupId: string,
  mode: ApplyMode,
  actorId: string,
): Promise<RoleApplicationResultDto> {
  const group = await prisma.group.findUnique({ where: { id: groupId } });
  if (!group) throw new NotFoundError();
  const roleKeys = await groupRoleKeys(groupId);
  if (roleKeys.length === 0) {
    throw new ConflictError("Grubun uygulanacak bir rolü yok.");
  }
  const roles = await prisma.role.findMany({
    where: { key: { in: roleKeys } },
  });
  const members = await loadMembers(groupId);

  let unchanged = 0;
  let protectedMembers = 0;
  const targets: Member[] = [];
  for (const m of members) {
    if (
      m.id === actorId ||
      (mode === "REPLACE" && isProtected(m, roleKeys, actorId))
    ) {
      protectedMembers++;
    } else if (mode === "MISSING_ONLY" && m.roleKeys.length > 0) {
      unchanged++;
    } else if (
      mode === "REPLACE" &&
      m.roleKeys.length === roleKeys.length &&
      roleKeys.every((k) => m.roleKeys.includes(k))
    ) {
      unchanged++;
    } else {
      targets.push(m);
    }
  }

  // Roles given and (for REPLACE) roles taken away must all be ones the actor holds.
  const taken =
    mode === "REPLACE"
      ? targets.flatMap((m) => m.roleKeys.filter((k) => !roleKeys.includes(k)))
      : [];
  await assertCanGrantRoles(await loadAuthorizedUser(actorId), [
    ...roleKeys,
    ...taken,
  ]);

  await prisma.$transaction(async (tx) => {
    await lockRoleEditGuard(tx);
    for (const m of targets) {
      if (mode === "REPLACE")
        await tx.userRole.deleteMany({ where: { userId: m.id } });
      await tx.userRole.createMany({
        data: roles.map((r) => ({
          userId: m.id,
          roleId: r.id,
          grantedById: actorId,
        })),
        skipDuplicates: true,
      });
      await writeAudit(
        {
          actorId,
          action: "USER_ROLES_SET_BY_GROUP",
          entityType: "User",
          entityId: m.id,
          metadata: {
            groupId,
            mode,
            before: m.roleKeys,
            after:
              mode === "REPLACE"
                ? roleKeys
                : [...new Set([...m.roleKeys, ...roleKeys])],
          },
        },
        tx,
      );
    }
    await writeAudit(
      {
        actorId,
        action: "GROUP_ROLES_APPLIED",
        entityType: "Group",
        entityId: groupId,
        metadata: {
          mode,
          roleKeys,
          changed: targets.length,
          unchanged,
          protectedMembers,
        },
      },
      tx,
    );
    await assertRoleEditHolderRemains(tx);
  });
  if (config.SESSION_REVOKE_ON_ROLE_CHANGE) {
    for (const m of targets) await revokeAllUserSessions(m.id, "ROLE_CHANGED");
  }
  return {
    mode,
    roleKeys,
    changed: targets.length,
    unchanged,
    protectedMembers,
  };
}
