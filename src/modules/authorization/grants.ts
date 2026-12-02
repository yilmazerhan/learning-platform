/**
 * "You cannot grant what you do not hold." One rule for every path that hands
 * out access (a role to a user, a role to a group, a person into a group that
 * carries roles, permissions into a role) and for acting on another person's
 * credentials (password reset, e-mail change, disabling).
 */
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { ForbiddenError } from "./errors";
import type { PermissionKey } from "./permissions";
import { loadAuthorizedUser } from "./service";
import type { AuthorizedUser } from "./types";

/** First permission in `needed` that `actor` does not hold, if any. */
function firstMissing(
  actor: AuthorizedUser,
  needed: Iterable<string>,
): PermissionKey | null {
  for (const key of needed) {
    if (!actor.permissions.has(key as PermissionKey)) {
      return key as PermissionKey;
    }
  }
  return null;
}

/** The actor may hand out these permissions: they hold every one of them. */
export function assertHoldsPermissions(
  actor: AuthorizedUser,
  permissionKeys: Iterable<string>,
): void {
  const missing = firstMissing(actor, permissionKeys);
  if (missing) throw new ForbiddenError(missing);
}

/** Granting or removing roles needs ROLE_EDIT and every permission of every role involved. */
export async function assertCanGrantRoles(
  actor: AuthorizedUser,
  roleKeys: readonly string[],
): Promise<void> {
  if (!actor.permissions.has("ROLE_EDIT"))
    throw new ForbiddenError("ROLE_EDIT");
  if (roleKeys.length === 0) return;
  const rows = await prisma.rolePermission.findMany({
    where: { role: { key: { in: [...roleKeys] } } },
    select: { permission: { select: { key: true } } },
  });
  assertHoldsPermissions(
    actor,
    rows.map((r) => r.permission.key),
  );
}

/** Touching another person's credentials (reset, e-mail, disable) is allowed only when they hold nothing the actor lacks. */
export async function assertCanActOnUser(
  actor: AuthorizedUser,
  targetUserId: string,
): Promise<void> {
  if (actor.id === targetUserId) return;
  const target = await loadAuthorizedUser(targetUserId);
  assertHoldsPermissions(actor, target.permissions);
}

/** Held across a transaction that could remove the last ROLE_EDIT holder, so two such changes cannot both pass. */
const ROLE_EDIT_LOCK_KEY = 4_100_201;

export async function lockRoleEditHolders(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(${ROLE_EDIT_LOCK_KEY})::text AS locked`;
}

/** Active, non-deleted users who hold ROLE_EDIT directly, through a group, or as administrators. */
export async function countActiveRoleEditHolders(
  tx: Prisma.TransactionClient,
): Promise<number> {
  const role: Prisma.RoleWhereInput = {
    OR: [
      { key: "ADMIN" },
      { permissions: { some: { permission: { key: "ROLE_EDIT" } } } },
    ],
  };
  return tx.user.count({
    where: {
      status: "ACTIVE",
      deletedAt: null,
      OR: [
        { roles: { some: { role } } },
        {
          groups: {
            some: { group: { isActive: true, roles: { some: { role } } } },
          },
        },
      ],
    },
  });
}
