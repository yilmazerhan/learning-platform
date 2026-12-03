/**
 * Append-only audit writes — DATABASE.md §7, SECURITY.md. The reporting
 * and admin-viewer side (filters, CSV export) lands in Phase 23; every
 * module that produces a security- or business-relevant event writes
 * through this one function starting now, so nothing needs retrofitting
 * later. Never pass a password, cookie, token or SAML assertion in
 * `metadata` — see SECURITY.md §7.
 */
import { prisma } from "@/server/db";
import { securityLogger } from "@/server/logger";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";

export interface AuditEventInput {
  actorId?: string | null;
  actorEmail?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Audit actions that are also security events: they go to the `security`
 * log stream (stdout/journald, for a SIEM) next to the AuditLog row. Only
 * ids and the action are logged, never an e-mail address or a secret.
 */
const SECURITY_ACTIONS: ReadonlySet<string> = new Set([
  "AUTH_LOGIN_FAILED",
  "AUTH_LOCKED_OUT",
  "AUTHZ_DENIED",
]);

export async function writeAudit(
  input: AuditEventInput,
  client: PrismaClient | Prisma.TransactionClient = prisma,
): Promise<void> {
  if (SECURITY_ACTIONS.has(input.action)) {
    const reason = input.metadata?.reason;
    securityLogger.warn(
      {
        event: input.action,
        actorId: input.actorId ?? undefined,
        entityId: input.entityId ?? undefined,
        ip: input.ipAddress ?? undefined,
        reason: typeof reason === "string" ? reason : undefined,
      },
      "Security event",
    );
  }
  await client.auditLog.create({
    data: {
      actorId: input.actorId ?? undefined,
      actorEmail: input.actorEmail ?? undefined,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? undefined,
      ipAddress: input.ipAddress ?? undefined,
      userAgent: input.userAgent ?? undefined,
      metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
    },
  });
}
