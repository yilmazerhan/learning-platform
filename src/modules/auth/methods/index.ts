/**
 * Which login methods are switched on. A switched-off method is refused by
 * the API too, not only hidden on the login page. LDAP also needs an
 * enabled directory connection; SAML also needs its environment
 * configuration (`AUTH_SAML_ENABLED`, certificates, ...).
 */
import type { AuthMethod } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { ConflictError } from "@/server/http/handler";
import { config } from "@/server/config";
import { writeAudit } from "@/modules/audit";
import { isDirectoryEnabled } from "@/modules/directory";

export interface AuthMethodsDto {
  local: boolean;
  ldap: boolean;
  saml: boolean;
}

export interface AuthMethodsAdminDto {
  local: { enabled: boolean; available: boolean };
  ldap: { enabled: boolean; available: boolean };
  saml: { enabled: boolean; available: boolean };
}

async function switches(): Promise<Record<AuthMethod, boolean>> {
  const rows = await prisma.authMethodSetting.findMany();
  const byMethod = new Map(rows.map((r) => [r.method, r.enabled]));
  return {
    // No row yet means "never switched off".
    LOCAL: byMethod.get("LOCAL") ?? true,
    LDAP: byMethod.get("LDAP") ?? true,
    SAML: byMethod.get("SAML") ?? true,
  };
}

export async function getAuthMethods(): Promise<AuthMethodsDto> {
  const on = await switches();
  return {
    local: on.LOCAL,
    ldap: on.LDAP && (await isDirectoryEnabled()),
    saml: on.SAML && config.AUTH_SAML_ENABLED,
  };
}

export async function isMethodUsable(method: AuthMethod): Promise<boolean> {
  const m = await getAuthMethods();
  return method === "LOCAL" ? m.local : method === "LDAP" ? m.ldap : m.saml;
}

export async function getAuthMethodsForAdmin(): Promise<AuthMethodsAdminDto> {
  const on = await switches();
  return {
    local: { enabled: on.LOCAL, available: true },
    ldap: { enabled: on.LDAP, available: await isDirectoryEnabled() },
    saml: { enabled: on.SAML, available: config.AUTH_SAML_ENABLED },
  };
}

export class LastMethodError extends ConflictError {
  constructor() {
    super(
      "En az bir giriş yöntemi açık ve kullanılabilir kalmalıdır.",
      "LAST_AUTH_METHOD",
    );
  }
}

export async function setAuthMethod(
  method: AuthMethod,
  enabled: boolean,
  actorId: string,
): Promise<AuthMethodsAdminDto> {
  const before = await getAuthMethods();
  const wouldBe: AuthMethodsDto = {
    ...before,
    [method.toLowerCase()]: enabled
      ? method === "LDAP"
        ? await isDirectoryEnabled()
        : method === "SAML"
          ? config.AUTH_SAML_ENABLED
          : true
      : false,
  };
  if (!wouldBe.local && !wouldBe.ldap && !wouldBe.saml) {
    throw new LastMethodError();
  }

  await prisma.$transaction(async (tx) => {
    await tx.authMethodSetting.upsert({
      where: { method },
      create: { method, enabled },
      update: { enabled },
    });
    // Disabling a method is often an incident response: its live sessions must end too.
    if (!enabled) {
      await tx.session.updateMany({
        where: { authProvider: method, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: "ADMIN" },
      });
    }
    await writeAudit(
      {
        actorId,
        action: "AUTH_METHOD_CHANGED",
        entityType: "AuthMethodSetting",
        entityId: method,
        metadata: { enabled },
      },
      tx,
    );
  });
  return getAuthMethodsForAdmin();
}
