/**
 * Applies a directory snapshot to the database. The same code path serves
 * the dry run and the real run: a dry run executes inside a transaction
 * that is rolled back, so the preview cannot drift from what a real sync
 * would do.
 *
 * Rules worth knowing:
 * - Users are matched on the directory's immutable id, never on a name.
 * - A local account with a password and the same e-mail is a conflict, not a
 *   match: silently converting a break-glass admin into a directory account
 *   would take its local login away. It is reported and skipped.
 * - An account without a password is linked by e-mail only when the sync can
 *   vouch for it (see `linkBlocker`): no SAML identity, no privileges beyond
 *   the baseline role, no course ownership. Anything else is a reported
 *   conflict, because a directory object that merely carries someone's `mail`
 *   must not inherit their roles and history.
 * - One colliding e-mail or username never aborts the run: the entry is
 *   skipped (or keeps its old value) with a warning, so leavers are still
 *   switched off.
 * - Accounts that left the directory are switched off, never deleted
 *   (certificates and history depend on them), and only a sync that switched
 *   one off may switch it back on.
 * - A directory group that disappears is switched off and its memberships are
 *   removed; if it comes back, the next sync restores them.
 * - A suspiciously large drop in the directory result aborts the run
 *   instead of switching off half the company.
 */
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { ConflictError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import { revokeAllUserSessions } from "@/modules/auth/session";
import { normalizeDn } from "./mapping";
import type { DirectorySnapshot } from "./types";

export interface SyncSummary {
  users: {
    created: number;
    updated: number;
    linked: number;
    deactivated: number;
    reactivated: number;
    unchanged: number;
  };
  groups: {
    created: number;
    updated: number;
    deactivated: number;
    membershipsAdded: number;
    membershipsRemoved: number;
  };
  /** Human-readable names for the preview screen (capped). */
  preview: {
    created: string[];
    deactivated: string[];
    reactivated: string[];
  };
  warnings: string[];
}

export class SyncSafetyError extends ConflictError {
  constructor(message: string) {
    super(message, "SYNC_SAFETY_STOP");
  }
}
export class SyncBusyError extends ConflictError {
  constructor(message: string) {
    super(message, "DIRECTORY_BUSY");
  }
}

const ADVISORY_LOCK_KEY = 7_001;
const PREVIEW_LIMIT = 25;
/** Below this many known directory users the percentage guard would only get in the way. */
const GUARD_MIN_EXISTING = 10;
const GUARD_MAX_DEACTIVATED_FRACTION = 0.5;

class RollbackForDryRun extends Error {
  constructor(public readonly summary: SyncSummary) {
    super("dry run");
  }
}

function slug(name: string): string {
  return (
    name
      .toLocaleLowerCase("tr")
      .replace(/ı/g, "i")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "dept"
  );
}

/** The one role an account may hold and still be linked: what SAML sign-in grants by default. */
const BASELINE_ROLE_KEY = "PARTICIPANT";

/**
 * Why an existing account without a matching directory id must NOT be linked
 * to a directory object by e-mail, or null when it is safe. A directory
 * operator controls `mail`, so linking hands over everything the account
 * holds; only an account that holds nothing sensitive may be linked.
 */
async function linkBlocker(
  tx: Prisma.TransactionClient,
  account: {
    id: string;
    externalIdentityId: string | null;
    passwordHash: string | null;
    deletedAt: Date | null;
    anonymizedAt: Date | null;
  },
): Promise<string | null> {
  if (account.deletedAt || account.anonymizedAt) return "hesap silinmiş";
  if (account.externalIdentityId) return "SAML kimliğine bağlı";
  if (account.passwordHash) return "parolalı hesap";
  const privileged = await tx.userRole.count({
    where: { userId: account.id, role: { key: { not: BASELINE_ROLE_KEY } } },
  });
  if (privileged > 0) return "ek rolleri var";
  const viaLocalGroup = await tx.groupRole.count({
    where: {
      group: { source: "LOCAL", members: { some: { userId: account.id } } },
    },
  });
  if (viaLocalGroup > 0) return "yerel grup rolleri var";
  const courses = await tx.course.count({
    where: {
      OR: [
        { ownerId: account.id },
        { instructors: { some: { userId: account.id } } },
      ],
    },
  });
  if (courses > 0) return "kurs sahibi veya eğitmeni";
  return null;
}

function emptySummary(warnings: string[]): SyncSummary {
  return {
    users: {
      created: 0,
      updated: 0,
      linked: 0,
      deactivated: 0,
      reactivated: 0,
      unchanged: 0,
    },
    groups: {
      created: 0,
      updated: 0,
      deactivated: 0,
      membershipsAdded: 0,
      membershipsRemoved: 0,
    },
    preview: { created: [], deactivated: [], reactivated: [] },
    warnings: [...warnings],
  };
}

function push(list: string[], value: string) {
  if (list.length < PREVIEW_LIMIT) list.push(value);
}

export async function applySnapshot(
  snapshot: DirectorySnapshot,
  options: { dryRun: boolean; actorId?: string | null },
): Promise<{ summary: SyncSummary; deactivatedUserIds: string[] }> {
  const summary = emptySummary(snapshot.warnings);
  const deactivatedUserIds: string[] = [];

  try {
    await prisma.$transaction(
      async (tx) => {
        const [{ locked }] = await tx.$queryRaw<
          { locked: boolean }[]
        >`SELECT pg_try_advisory_xact_lock(${ADVISORY_LOCK_KEY}) AS locked`;
        if (!locked)
          throw new SyncBusyError("Başka bir senkronizasyon sürüyor.");

        // ---- guard ------------------------------------------------------
        const knownActive = await tx.user.findMany({
          where: { source: "DIRECTORY", status: "ACTIVE" },
          select: { id: true, externalId: true },
        });
        const seen = new Set(snapshot.users.map((u) => u.externalId));
        const missing = knownActive.filter(
          (u) => u.externalId && !seen.has(u.externalId),
        );
        if (
          knownActive.length >= GUARD_MIN_EXISTING &&
          missing.length / knownActive.length > GUARD_MAX_DEACTIVATED_FRACTION
        ) {
          throw new SyncSafetyError(
            `Güvenlik durdurması: ${knownActive.length} aktif dizin kullanıcısından ${missing.length} tanesi dizin sonucunda yok. Filtreleri ve bağlantıyı kontrol edin; hiçbir şey değiştirilmedi.`,
          );
        }

        // ---- departments ------------------------------------------------
        const departmentIds = new Map<string, string>();
        for (const name of new Set(
          snapshot.users
            .map((u) => u.department)
            .filter((d): d is string => !!d),
        )) {
          const key = slug(name);
          const dept = await tx.department.upsert({
            where: { key },
            create: { key, name },
            update: {},
            select: { id: true },
          });
          departmentIds.set(name, dept.id);
        }

        // ---- users ------------------------------------------------------
        const idByExternal = new Map<string, string>();
        const idByDn = new Map<string, string>();
        for (const du of snapshot.users) {
          const departmentId = du.department
            ? (departmentIds.get(du.department) ?? null)
            : null;
          const byExternal = await tx.user.findUnique({
            where: { externalId: du.externalId },
          });
          let existing = byExternal;
          let linking = false;

          if (!existing) {
            const byEmail = await tx.user.findUnique({
              where: { email: du.email },
            });
            if (byEmail) {
              // A directory account that sync itself switched off and that now
              // reappears under a new id (account re-created, person rehired)
              // is the same person: re-link it instead of leaving it dead,
              // but only when it holds nothing the sync cannot vouch for.
              const rehired =
                byEmail.source === "DIRECTORY" &&
                byEmail.directoryDeactivatedAt !== null;
              if (
                !rehired &&
                (byEmail.source === "DIRECTORY" || byEmail.passwordHash)
              ) {
                summary.warnings.push(
                  `${du.email}: aynı e-postaya sahip ${byEmail.source === "DIRECTORY" ? "başka bir dizin kullanıcısı" : "parolalı yerel hesap"} var; atlandı.`,
                );
                continue;
              }
              const blocker = await linkBlocker(tx, byEmail);
              if (blocker) {
                summary.warnings.push(
                  `${du.email}: aynı e-postaya sahip hesap dizin nesnesine bağlanmadı (${blocker}); atlandı.`,
                );
                continue;
              }
              existing = byEmail;
              linking = true;
            }
          }

          // Collisions are detected before writing: a unique violation would
          // abort the whole transaction and with it the switch-off of leavers.
          let email = du.email;
          let username: string | undefined = du.username;
          if (existing) {
            const emailOwner = await tx.user.findUnique({
              where: { email: du.email },
              select: { id: true },
            });
            if (emailOwner && emailOwner.id !== existing.id) {
              summary.warnings.push(
                `${du.email}: e-posta başka bir hesapta kullanılıyor; ${existing.email} olarak bırakıldı.`,
              );
              email = existing.email;
            }
          }
          const usernameOwner = await tx.user.findUnique({
            where: { username: du.username },
            select: { id: true },
          });
          if (usernameOwner && usernameOwner.id !== existing?.id) {
            summary.warnings.push(
              `${du.email}: kullanıcı adı "${du.username}" başka bir hesapta kullanılıyor; ${existing && !linking ? "eski değer korundu" : "atlandı"}.`,
            );
            if (!existing || linking) continue;
            username = existing.username ?? undefined;
          }
          const data = {
            displayName: du.displayName,
            firstName: du.firstName,
            lastName: du.lastName,
            jobTitle: du.jobTitle,
            departmentId,
            username,
            email,
          };

          if (!existing) {
            const created = await tx.user.create({
              data: {
                ...data,
                source: "DIRECTORY",
                externalId: du.externalId,
                authProvider: "LDAP",
                status: "ACTIVE",
              },
            });
            summary.users.created++;
            push(summary.preview.created, du.displayName);
            idByExternal.set(du.externalId, created.id);
            idByDn.set(normalizeDn(du.dn), created.id);
            continue;
          }

          const wasOff = existing.status !== "ACTIVE";
          const reactivate = wasOff && existing.directoryDeactivatedAt !== null;
          const changed =
            linking ||
            reactivate ||
            existing.displayName !== data.displayName ||
            existing.firstName !== data.firstName ||
            existing.lastName !== data.lastName ||
            existing.jobTitle !== data.jobTitle ||
            existing.departmentId !== data.departmentId ||
            (data.username !== undefined &&
              existing.username !== data.username) ||
            existing.email !== data.email;

          if (changed) {
            await tx.user.update({
              where: { id: existing.id },
              data: {
                ...data,
                source: "DIRECTORY",
                externalId: du.externalId,
                authProvider:
                  existing.authProvider === "SAML" ? "SAML" : "LDAP",
                ...(reactivate
                  ? { status: "ACTIVE", directoryDeactivatedAt: null }
                  : {}),
              },
            });
            if (linking) summary.users.linked++;
            else summary.users.updated++;
            if (reactivate) {
              summary.users.reactivated++;
              push(summary.preview.reactivated, du.displayName);
            }
          } else {
            summary.users.unchanged++;
          }
          idByExternal.set(du.externalId, existing.id);
          idByDn.set(normalizeDn(du.dn), existing.id);
        }

        // ---- managers ---------------------------------------------------
        for (const du of snapshot.users) {
          const userId = idByExternal.get(du.externalId);
          if (!userId) continue;
          const managerId = du.managerDn
            ? (idByDn.get(normalizeDn(du.managerDn)) ?? null)
            : null;
          const current = await tx.user.findUniqueOrThrow({
            where: { id: userId },
            select: { managerId: true },
          });
          if (current.managerId !== managerId) {
            await tx.user.update({
              where: { id: userId },
              data: { managerId },
            });
          }
        }

        // ---- users that left the directory ----------------------------
        for (const gone of missing) {
          const user = await tx.user.findUniqueOrThrow({
            where: { id: gone.id },
            select: { displayName: true },
          });
          await tx.user.update({
            where: { id: gone.id },
            data: { status: "DISABLED", directoryDeactivatedAt: new Date() },
          });
          summary.users.deactivated++;
          push(summary.preview.deactivated, user.displayName);
          deactivatedUserIds.push(gone.id);
        }

        // ---- groups -----------------------------------------------------
        const seenGroups = new Set<string>();
        for (const dg of snapshot.groups) {
          seenGroups.add(dg.externalId);
          const existing = await tx.group.findUnique({
            where: { externalId: dg.externalId },
          });
          const key = `dir-${dg.externalId}`;
          let groupId: string;
          if (!existing) {
            const created = await tx.group.create({
              data: {
                key,
                name: dg.name,
                description: dg.description,
                source: "DIRECTORY",
                externalId: dg.externalId,
                isActive: true,
              },
            });
            groupId = created.id;
            summary.groups.created++;
          } else {
            groupId = existing.id;
            if (
              existing.name !== dg.name ||
              existing.description !== dg.description ||
              !existing.isActive
            ) {
              await tx.group.update({
                where: { id: existing.id },
                data: {
                  name: dg.name,
                  description: dg.description,
                  isActive: true,
                },
              });
              summary.groups.updated++;
            }
          }

          const desired = new Set(
            dg.memberExternalIds
              .map((id) => idByExternal.get(id))
              .filter((id): id is string => !!id),
          );
          const current = await tx.userGroup.findMany({
            where: { groupId },
            select: { userId: true },
          });
          const currentIds = new Set(current.map((c) => c.userId));
          const toAdd = [...desired].filter((id) => !currentIds.has(id));
          const toRemove = [...currentIds].filter((id) => !desired.has(id));
          if (toAdd.length) {
            await tx.userGroup.createMany({
              data: toAdd.map((userId) => ({ userId, groupId })),
              skipDuplicates: true,
            });
          }
          if (toRemove.length) {
            await tx.userGroup.deleteMany({
              where: { groupId, userId: { in: toRemove } },
            });
          }
          summary.groups.membershipsAdded += toAdd.length;
          summary.groups.membershipsRemoved += toRemove.length;
        }

        // A group that left the directory grants nothing any more: switch it
        // off and drop its memberships (the group, its role grants and its
        // history stay). If it reappears, the loop above refills it.
        const staleGroups = await tx.group.findMany({
          where: {
            source: "DIRECTORY",
            externalId: { notIn: [...seenGroups] },
          },
          select: { id: true, isActive: true },
        });
        if (staleGroups.length) {
          const staleIds = staleGroups.map((g) => g.id);
          const newlyOff = staleGroups.filter((g) => g.isActive);
          if (newlyOff.length) {
            await tx.group.updateMany({
              where: { id: { in: newlyOff.map((g) => g.id) } },
              data: { isActive: false },
            });
            summary.groups.deactivated += newlyOff.length;
          }
          const removed = await tx.userGroup.deleteMany({
            where: { groupId: { in: staleIds } },
          });
          summary.groups.membershipsRemoved += removed.count;
        }

        if (options.dryRun) throw new RollbackForDryRun(summary);

        await writeAudit(
          {
            actorId: options.actorId ?? undefined,
            action: "DIRECTORY_SYNC_APPLIED",
            entityType: "DirectoryConnection",
            entityId: "1",
            metadata: {
              users: summary.users,
              groups: summary.groups,
              warnings: summary.warnings.length,
            } as unknown as Prisma.InputJsonObject,
          },
          tx,
        );
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  } catch (error) {
    if (error instanceof RollbackForDryRun) {
      return { summary: error.summary, deactivatedUserIds: [] };
    }
    throw error;
  }

  // Sessions are revoked after commit so a rolled-back run never logs anyone out.
  for (const id of deactivatedUserIds) {
    await revokeAllUserSessions(id, "USER_DISABLED");
  }
  return { summary, deactivatedUserIds };
}
