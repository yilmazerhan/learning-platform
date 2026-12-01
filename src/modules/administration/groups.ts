/**
 * Group administration. Groups come in two kinds: LOCAL groups are fully
 * edited here; DIRECTORY groups are imported and owned by the directory
 * sync (name and members are read-only here), but a role can be granted to
 * either kind. A role granted to a group reaches every member.
 */
import { prisma } from "@/server/db";
import { NotFoundError, ConflictError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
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

export async function listGroups(): Promise<GroupDto[]> {
  const groups = await prisma.group.findMany({ orderBy: { name: "asc" } });
  return Promise.all(groups.map((g) => toGroupDto(g.id)));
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

  await prisma.$transaction(async (tx) => {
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
  });
  return toGroupDto(groupId);
}
