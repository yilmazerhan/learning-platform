/**
 * User administration — API.md's `/api/v1/users*`, UI_UX_SPEC.md §6's
 * Users section. "An administrator can run the system without touching
 * the database" (IMPLEMENTATION_PLAN.md Phase 21) starts here: create,
 * enable/disable (with session revocation), role assignment, and
 * LOCAL-only password reset — Entra users never get a password
 * affordance because `authProvider === "LOCAL"` gates every one of these
 * password-shaped operations, the same check `auth/local` itself uses.
 */
import { randomBytes, createHash } from "node:crypto";
import type {
  AuthProvider,
  Prisma,
  UserStatus,
} from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  ConflictError,
  NotFoundError,
  ProviderMismatchError,
  PasswordPolicyError,
} from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import {
  ForbiddenError,
  assertCanActOnUser,
  assertCanGrantRoles,
  loadAuthorizedUser,
} from "@/modules/authorization";
import {
  assertRoleEditHolderRemains,
  lockRoleEditGuard,
} from "./role-edit-guard";
import { revokeAllUserSessions } from "@/modules/auth/session";
import { hashPassword, checkPasswordPolicy } from "@/modules/auth/local";
import { sendTemplatedEmail } from "@/modules/email";
import { getPlatformName } from "@/modules/branding";

export interface UserSummaryDto {
  id: string;
  email: string;
  displayName: string;
  jobTitle: string | null;
  departmentId: string | null;
  departmentName: string | null;
  status: UserStatus;
  authProvider: AuthProvider;
  source: "LOCAL" | "DIRECTORY";
  username: string | null;
  roleKeys: string[];
  /** Groups the user belongs to, by name. */
  groups: { id: string; name: string }[];
  lastLoginAt: string | null;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const SUMMARY_INCLUDE = {
  department: { select: { name: true } },
  roles: { include: { role: true } },
  groups: { include: { group: { select: { id: true, name: true } } } },
} satisfies Prisma.UserInclude;

async function toSummary(
  user: Prisma.UserGetPayload<{ include: typeof SUMMARY_INCLUDE }>,
): Promise<UserSummaryDto> {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    jobTitle: user.jobTitle,
    departmentId: user.departmentId,
    departmentName: user.department?.name ?? null,
    status: user.status,
    authProvider: user.authProvider,
    source: user.source,
    username: user.username,
    roleKeys: user.roles.map((r) => r.role.key),
    groups: user.groups
      .map((g) => ({ id: g.group.id, name: g.group.name }))
      .sort((a, b) => a.name.localeCompare(b.name, "tr")),
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
  };
}

export interface ListUsersFilters {
  q?: string;
  status?: UserStatus;
  departmentId?: string;
  page: number;
  pageSize: number;
}

/**
 * Ids of the users whose name, e-mail or username contains every word of the
 * query, ignoring case and accents (so "ozdemir" finds "Özdemir"; the
 * `unaccent` extension also folds Turkish İ and ı).
 */
async function searchUserIds(q: string): Promise<string[]> {
  const patterns = q
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`);
  if (patterns.length === 0) return [];
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "User"
    WHERE "deletedAt" IS NULL
      AND lower(unaccent(concat_ws(' ', "displayName", "email", "username", (
            SELECT string_agg(g."name", ' ') FROM "UserGroup" ug
            JOIN "Group" g ON g."id" = ug."groupId" WHERE ug."userId" = "User"."id"))))
          LIKE ALL (SELECT lower(unaccent(p)) FROM unnest(${patterns}::text[]) AS p)`;
  return rows.map((r) => r.id);
}

export async function listUsers(
  filters: ListUsersFilters,
): Promise<{ items: UserSummaryDto[]; total: number }> {
  const matchingIds = filters.q ? await searchUserIds(filters.q) : null;
  const where: Prisma.UserWhereInput = {
    deletedAt: null,
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
    ...(matchingIds ? { id: { in: matchingIds } } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      where,
      include: SUMMARY_INCLUDE,
      orderBy: { displayName: "asc" },
      skip: (filters.page - 1) * filters.pageSize,
      take: filters.pageSize,
    }),
    prisma.user.count({ where }),
  ]);

  return { items: await Promise.all(rows.map(toSummary)), total };
}

export async function getUserDetail(id: string): Promise<UserSummaryDto> {
  const user = await prisma.user.findUnique({
    where: { id },
    include: SUMMARY_INCLUDE,
  });
  if (!user || user.deletedAt) throw new NotFoundError();
  return toSummary(user);
}

export interface CreateUserInput {
  email: string;
  displayName: string;
  firstName: string;
  lastName: string;
  jobTitle?: string;
  departmentId?: string | null;
  roleKeys: string[];
}

/** Created LOCAL, PENDING, with no password — a reset link (the same `password_reset` template, no separate "welcome" email invented) is how they set their first one. */
export async function createUser(
  input: CreateUserInput,
  actorId: string,
): Promise<UserSummaryDto> {
  const roleKeys = [...new Set(input.roleKeys)];
  if (roleKeys.length > 0) {
    await assertCanGrantRoles(await loadAuthorizedUser(actorId), roleKeys);
    const known = await prisma.role.count({ where: { key: { in: roleKeys } } });
    if (known !== roleKeys.length) throw new NotFoundError("Rol bulunamadı.");
  }
  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email: input.email.trim().toLowerCase(),
        displayName: input.displayName,
        firstName: input.firstName,
        lastName: input.lastName,
        jobTitle: input.jobTitle ?? null,
        departmentId: input.departmentId ?? null,
        authProvider: "LOCAL",
        status: "PENDING",
      },
    });

    if (roleKeys.length > 0) {
      const roles = await tx.role.findMany({
        where: { key: { in: roleKeys } },
      });
      await tx.userRole.createMany({
        data: roles.map((role) => ({
          userId: created.id,
          roleId: role.id,
          grantedById: actorId,
        })),
      });
    }

    await writeAudit(
      {
        actorId,
        action: "USER_CREATED",
        entityType: "User",
        entityId: created.id,
      },
      tx,
    );

    const rawToken = randomBytes(32).toString("base64url");
    await tx.passwordResetToken.create({
      data: {
        userId: created.id,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(
          Date.now() + config.PASSWORD_RESET_TTL_MINUTES * 60_000,
        ),
      },
    });
    await sendTemplatedEmail(
      {
        templateKey: "password_reset",
        to: created.email,
        variables: {
          appName: await getPlatformName(),
          resetUrl: `${config.APP_URL}/reset-password?token=${rawToken}`,
          ttlMinutes: config.PASSWORD_RESET_TTL_MINUTES,
        },
        userId: created.id,
      },
      tx,
    );

    return created;
  });

  return getUserDetail(user.id);
}

export interface UpdateUserInput {
  email?: string;
  displayName?: string;
  jobTitle?: string | null;
  departmentId?: string | null;
  timezone?: string | null;
}

export async function updateUser(
  id: string,
  input: UpdateUserInput,
  actorId: string,
): Promise<UserSummaryDto> {
  const existing = await prisma.user.findUnique({ where: { id } });
  if (!existing || existing.deletedAt) throw new NotFoundError();
  if (existing.source === "DIRECTORY") {
    throw new ConflictError(
      "Bu kullanıcı dizinden içe aktarılıyor; profil bilgileri yalnızca dizinde değiştirilebilir.",
    );
  }

  const emailChanged =
    input.email !== undefined && input.email !== existing.email.toLowerCase();
  if (emailChanged && existing.authProvider !== "LOCAL") {
    // SAML sign-in rewrites the email from the identity provider's claim, so a
    // change made here would silently revert at the next login.
    throw new ConflictError(
      "Bu kullanıcı Entra ID ile giriş yapıyor; e-posta adresi kimlik sağlayıcıdan gelir.",
    );
  }
  // Changing an e-mail address lets forgot-password take the account over.
  if (emailChanged) {
    await assertCanActOnUser(await loadAuthorizedUser(actorId), id);
  }
  const { email, ...rest } = input;
  const data = emailChanged ? { ...rest, email } : rest;

  try {
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data });
      // A reset link sent to the old address must not outlive the change.
      if (emailChanged)
        await tx.passwordResetToken.deleteMany({
          where: { userId: id, usedAt: null },
        });
      await writeAudit(
        {
          actorId,
          action: "USER_UPDATED",
          entityType: "User",
          entityId: id,
          metadata: emailChanged
            ? { emailChangedFrom: existing.email, emailChangedTo: email }
            : undefined,
        },
        tx,
      );
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") {
      throw new ConflictError(
        "Bu e-posta adresi başka bir kullanıcıda kayıtlı.",
      );
    }
    throw err;
  }
  return getUserDetail(id);
}

/** `POST /:id/enable` / `POST /:id/disable` (API.md) — disabling revokes every session immediately (AUTHENTICATION.md's "immediate invalidation on user disablement"). */
export async function setUserEnabled(
  id: string,
  enabled: boolean,
  actorId: string,
): Promise<UserSummaryDto> {
  const existing = await prisma.user.findUnique({ where: { id } });
  if (!existing || existing.deletedAt) throw new NotFoundError();
  // Re-enabling is as much an act on the account as disabling: the same rule, both directions.
  await assertCanActOnUser(await loadAuthorizedUser(actorId), id);
  if (enabled && existing.directoryDeactivatedAt !== null) {
    // The directory sync disabled this person because they left the directory; it re-enables them if they return.
    throw new ConflictError(
      "Bu hesap dizinde bulunmadığı için devre dışı bırakıldı; dizinde yeniden görününce otomatik etkinleşir.",
    );
  }

  await prisma.$transaction(async (tx) => {
    if (!enabled) await lockRoleEditGuard(tx);
    await tx.user.update({
      where: { id },
      data: { status: enabled ? "ACTIVE" : "DISABLED" },
    });
    if (!enabled) await assertRoleEditHolderRemains(tx);
  });
  if (!enabled) {
    await revokeAllUserSessions(id, "USER_DISABLED");
  }
  await writeAudit({
    actorId,
    action: enabled ? "USER_ENABLED" : "USER_DISABLED",
    entityType: "User",
    entityId: id,
  });
  return getUserDetail(id);
}

export async function assignRole(
  userId: string,
  roleKey: string,
  actorId: string,
): Promise<UserSummaryDto> {
  const [user, role] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId } }),
    prisma.role.findUnique({ where: { key: roleKey } }),
  ]);
  if (!user || user.deletedAt || !role) throw new NotFoundError();
  // Nobody grants roles to themselves, and nobody grants what they do not hold.
  if (userId === actorId) throw new ForbiddenError("ROLE_EDIT");
  await assertCanGrantRoles(await loadAuthorizedUser(actorId), [roleKey]);

  await prisma.$transaction(async (tx) => {
    await tx.userRole.upsert({
      where: { userId_roleId: { userId, roleId: role.id } },
      create: { userId, roleId: role.id, grantedById: actorId },
      update: {},
    });
    await writeAudit(
      {
        actorId,
        action: "USER_ROLE_ASSIGNED",
        entityType: "User",
        entityId: userId,
        metadata: { roleKey },
      },
      tx,
    );
  });
  if (config.SESSION_REVOKE_ON_ROLE_CHANGE) {
    await revokeAllUserSessions(userId, "ROLE_CHANGED");
  }
  return getUserDetail(userId);
}

export async function removeRole(
  userId: string,
  roleKey: string,
  actorId: string,
): Promise<UserSummaryDto> {
  const role = await prisma.role.findUnique({ where: { key: roleKey } });
  if (!role) throw new NotFoundError();
  await assertCanGrantRoles(await loadAuthorizedUser(actorId), [roleKey]);

  await prisma.$transaction(async (tx) => {
    await lockRoleEditGuard(tx);
    await tx.userRole.deleteMany({ where: { userId, roleId: role.id } });
    await assertRoleEditHolderRemains(tx);
    await writeAudit(
      {
        actorId,
        action: "USER_ROLE_REMOVED",
        entityType: "User",
        entityId: userId,
        metadata: { roleKey },
      },
      tx,
    );
  });
  if (config.SESSION_REVOKE_ON_ROLE_CHANGE) {
    await revokeAllUserSessions(userId, "ROLE_CHANGED");
  }
  return getUserDetail(userId);
}

/** `POST /:id/password-reset` — LOCAL only, `409 PROVIDER_MISMATCH` for Entra (API.md). Sets the password directly (an admin action, not a self-service token flow) and forces a change at next login. */
export async function adminResetPassword(
  id: string,
  newPassword: string,
  actorId: string,
): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user || user.deletedAt) throw new NotFoundError();
  if (user.authProvider !== "LOCAL") {
    throw new ProviderMismatchError();
  }
  await assertCanActOnUser(await loadAuthorizedUser(actorId), id);
  const violations = checkPasswordPolicy(newPassword, {
    email: user.email,
    displayName: user.displayName,
  });
  if (violations.length > 0) throw new PasswordPolicyError(violations);

  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: {
        passwordHash,
        passwordUpdatedAt: new Date(),
        mustChangePassword: true,
        failedLoginCount: 0,
        lockedUntil: null,
        status: user.status === "PENDING" ? "ACTIVE" : user.status,
      },
    });
    await tx.passwordResetToken.deleteMany({
      where: { userId: id, usedAt: null },
    });
    await tx.session.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: "PASSWORD_CHANGED" },
    });
    await writeAudit(
      {
        actorId,
        action: "USER_PASSWORD_RESET_BY_ADMIN",
        entityType: "User",
        entityId: id,
      },
      tx,
    );
  });
}

export interface AdminSessionDto {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  authProvider: string;
}

/** `GET /:id/sessions` (API.md) — an admin's view of another user's active sessions. */
export async function listUserSessions(
  userId: string,
): Promise<AdminSessionDto[]> {
  const sessions = await prisma.session.findMany({
    where: { userId, revokedAt: null },
    orderBy: { lastSeenAt: "desc" },
  });
  return sessions.map((s) => ({
    id: s.id,
    createdAt: s.createdAt.toISOString(),
    lastSeenAt: s.lastSeenAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
    ipAddress: s.ipAddress,
    userAgent: s.userAgent,
    authProvider: s.authProvider,
  }));
}

/** `DELETE /:id/sessions` (API.md) — revokes every active session for that user. */
export async function revokeAllSessionsForUser(
  userId: string,
  actorId: string,
): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.deletedAt) throw new NotFoundError();
  await assertCanActOnUser(await loadAuthorizedUser(actorId), userId);

  await revokeAllUserSessions(userId, "ADMIN");
  await writeAudit({
    actorId,
    action: "USER_SESSIONS_REVOKED",
    entityType: "User",
    entityId: userId,
  });
}
