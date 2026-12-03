/**
 * The RBAC decision service — AUTHENTICATION.md. `can`/`assert` are pure
 * and synchronous: everything they need is loaded once by the caller, so a
 * decision never triggers a surprise query.
 *
 * Effective permissions are the union of the roles granted directly to the
 * user and the roles granted to the groups the user belongs to. There are
 * no deny rules, so the union is the whole story.
 */
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { PERMISSIONS, type PermissionKey } from "./permissions";
import type { AuthorizedUser, PolicyResource } from "./types";
import { ForbiddenError } from "./errors";

const COURSE_SCOPED = new Set<PermissionKey>([
  "COURSE_VIEW",
  "COURSE_EDIT",
  "COURSE_DELETE",
]);

/**
 * A grant is necessary but, for course permissions on a concrete course,
 * not sufficient: an instructor works on their own and co-taught courses,
 * and only COURSE_MANAGE_ALL (admins) reaches every course.
 */
export function can(
  user: AuthorizedUser,
  permission: PermissionKey,
  resource?: PolicyResource,
): boolean {
  if (!user.permissions.has(permission)) return false;
  if (COURSE_SCOPED.has(permission) && resource?.kind === "course") {
    // A reviewer reads any course (never edits it) so they can judge what they approve.
    if (permission === "COURSE_VIEW" && user.permissions.has("COURSE_REVIEW")) {
      return true;
    }
    if (user.permissions.has("COURSE_MANAGE_ALL")) return true;
    // Deleting or archiving is the owner's call; a co-instructor edits but does not discard the course.
    if (permission === "COURSE_DELETE") return resource.ownerId === user.id;
    return (
      resource.ownerId === user.id || resource.instructorIds.includes(user.id)
    );
  }
  return true;
}

export function assert(
  user: AuthorizedUser,
  permission: PermissionKey,
  resource?: PolicyResource,
): void {
  if (!can(user, permission, resource)) {
    throw new ForbiddenError(permission);
  }
}

/** A group grants nothing while it is switched off (or the directory dropped it). */
const ACTIVE_GROUP = { isActive: true } as const;

/** Resolves everything a policy decision needs about a user, in one shot. */
export async function loadAuthorizedUser(
  userId: string,
): Promise<AuthorizedUser> {
  const [user, permissionRows, groupRows] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        departmentId: true,
        department: { select: { isActive: true, deletedAt: true } },
      },
    }),
    prisma.permission.findMany({
      where: {
        roles: {
          some: {
            role: {
              OR: [
                { users: { some: { userId } } },
                {
                  groups: {
                    some: {
                      group: { ...ACTIVE_GROUP, members: { some: { userId } } },
                    },
                  },
                },
              ],
            },
          },
        },
      },
      select: { key: true },
    }),
    prisma.userGroup.findMany({
      where: { userId, group: ACTIVE_GROUP },
      select: { groupId: true },
    }),
  ]);

  // An inactive or deleted department no longer opens restricted courses to its people.
  const departmentLive =
    user.department !== null &&
    user.department.isActive &&
    user.department.deletedAt === null;

  return {
    id: userId,
    departmentId: departmentLive ? user.departmentId : null,
    permissions: new Set(permissionRows.map((p) => p.key as PermissionKey)),
    groupIds: new Set(groupRows.map((g) => g.groupId)),
  };
}

/** A Prisma user filter: holds `permission` through a role, directly or through an active group. */
export function userHasPermissionWhere(
  permission: PermissionKey,
): Prisma.UserWhereInput {
  const role = { permissions: { some: { permission: { key: permission } } } };
  return {
    OR: [
      { roles: { some: { role } } },
      {
        groups: {
          some: { group: { ...ACTIVE_GROUP, roles: { some: { role } } } },
        },
      },
    ],
  };
}

/** Active users holding `permission` through a role, directly or through a group. */
export async function usersWithPermission(
  permission: PermissionKey,
): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: { status: "ACTIVE", ...userHasPermissionWhere(permission) },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

/**
 * Where each effective permission of a user comes from, for the user page:
 * "this person sees this screen because role X, granted directly or via
 * group Y".
 */
export interface PermissionSource {
  permission: PermissionKey;
  roleKey: string;
  via:
    { kind: "direct" } | { kind: "group"; groupId: string; groupName: string };
}

export async function explainPermissions(
  userId: string,
): Promise<PermissionSource[]> {
  const [direct, viaGroups] = await Promise.all([
    prisma.userRole.findMany({
      where: { userId },
      select: {
        role: {
          select: {
            key: true,
            permissions: { select: { permission: { select: { key: true } } } },
          },
        },
      },
    }),
    prisma.groupRole.findMany({
      where: { group: { ...ACTIVE_GROUP, members: { some: { userId } } } },
      select: {
        group: { select: { id: true, name: true } },
        role: {
          select: {
            key: true,
            permissions: { select: { permission: { select: { key: true } } } },
          },
        },
      },
    }),
  ]);

  const out: PermissionSource[] = [];
  for (const row of direct) {
    for (const p of row.role.permissions) {
      out.push({
        permission: p.permission.key as PermissionKey,
        roleKey: row.role.key,
        via: { kind: "direct" },
      });
    }
  }
  for (const row of viaGroups) {
    for (const p of row.role.permissions) {
      out.push({
        permission: p.permission.key as PermissionKey,
        roleKey: row.role.key,
        via: {
          kind: "group",
          groupId: row.group.id,
          groupName: row.group.name,
        },
      });
    }
  }
  return out;
}

/**
 * Grant-only permissions serialized as booleans for UI gating (nav items,
 * admin-area visibility). The button and the server never disagree because
 * both read the same `user.permissions` set this comes from.
 */
export function serializeGrants(
  user: AuthorizedUser,
): Record<PermissionKey, boolean> {
  const grants = {} as Record<PermissionKey, boolean>;
  for (const permission of PERMISSIONS) {
    grants[permission.key] = user.permissions.has(permission.key);
  }
  return grants;
}
