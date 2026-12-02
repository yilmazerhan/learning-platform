/**
 * Directory connection settings, connection test, sync runs.
 * The bind password is AES-256-GCM encrypted at rest and never returned.
 */
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { decryptSecret, encryptSecret } from "@/server/secrets";
import { NotFoundError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import {
  checkConnection,
  DirectoryUnavailableError,
  fetchSnapshot,
} from "./client";
import { applySnapshot, type SyncSummary } from "./sync";
import {
  presetFor,
  type AttributeMap,
  type DirectoryConnectionConfig,
} from "./types";

const attributeMapSchema = z
  .object({
    userId: z.string().min(1),
    userIdIsBinaryGuid: z.boolean(),
    username: z.string().min(1),
    email: z.string().min(1),
    firstName: z.string(),
    lastName: z.string(),
    displayName: z.string(),
    jobTitle: z.string(),
    department: z.string(),
    manager: z.string(),
    groupId: z.string().min(1),
    groupIdIsBinaryGuid: z.boolean(),
    groupName: z.string().min(1),
    groupDescription: z.string(),
    groupMemberDns: z.array(z.string().min(1)),
    groupMemberUids: z.string(),
  })
  .strict();

export const directoryConnectionSchema = z
  .object({
    enabled: z.boolean(),
    type: z.enum(["AD", "LDAP"]),
    url: z.string().trim().max(500),
    startTls: z.boolean(),
    caCertificate: z.string().max(20_000).nullable(),
    bindDn: z.string().trim().max(500),
    /** Omit to keep the stored password. */
    bindPassword: z.string().min(1).max(1024).optional(),
    userBase: z.string().trim().max(500),
    userFilter: z.string().trim().max(2000),
    groupBase: z.string().trim().max(500),
    groupFilter: z.string().trim().max(2000),
    attributeMap: attributeMapSchema,
    nestedGroups: z.boolean(),
    syncIntervalMinutes: z.number().int().min(5).max(1440),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.enabled) return;
    const need = (path: keyof typeof v, message: string) => {
      if (!String(v[path] ?? "").trim()) {
        ctx.addIssue({ code: "custom", path: [path], message });
      }
    };
    need("url", "Sunucu adresi zorunludur.");
    need("bindDn", "Servis hesabı (Bind DN) zorunludur.");
    need("userBase", "Kullanıcı arama tabanı zorunludur.");
    need("userFilter", "Kullanıcı filtresi zorunludur.");
    if (v.url && !/^ldaps?:\/\//i.test(v.url)) {
      ctx.addIssue({
        code: "custom",
        path: ["url"],
        message: "Adres ldaps:// veya ldap:// ile başlamalıdır.",
      });
    }
  });
export type DirectoryConnectionInput = z.infer<
  typeof directoryConnectionSchema
>;

export interface DirectoryConnectionDto {
  enabled: boolean;
  type: "AD" | "LDAP";
  url: string;
  startTls: boolean;
  caCertificate: string | null;
  bindDn: string;
  hasBindPassword: boolean;
  userBase: string;
  userFilter: string;
  groupBase: string;
  groupFilter: string;
  attributeMap: AttributeMap;
  nestedGroups: boolean;
  syncIntervalMinutes: number;
}

async function loadRow() {
  return prisma.directoryConnection.upsert({
    where: { id: 1 },
    create: { id: 1 },
    update: {},
  });
}

function parseMap(value: Prisma.JsonValue): AttributeMap {
  const parsed = attributeMapSchema.safeParse(value);
  return parsed.success ? parsed.data : presetFor("AD").attributeMap;
}

export async function getDirectoryConnection(): Promise<DirectoryConnectionDto> {
  const row = await loadRow();
  return {
    enabled: row.enabled,
    type: row.type,
    url: row.url,
    startTls: row.startTls,
    caCertificate: row.caCertificate,
    bindDn: row.bindDn,
    hasBindPassword: row.bindPasswordEnc !== null,
    userBase: row.userBase,
    userFilter: row.userFilter || presetFor(row.type).userFilter,
    groupBase: row.groupBase,
    groupFilter: row.groupFilter || presetFor(row.type).groupFilter,
    attributeMap: parseMap(row.attributeMap),
    nestedGroups: row.nestedGroups,
    syncIntervalMinutes: row.syncIntervalMinutes,
  };
}

export async function loadConnectionConfig(): Promise<DirectoryConnectionConfig> {
  const row = await loadRow();
  return {
    type: row.type,
    url: row.url,
    startTls: row.startTls,
    caCertificate: row.caCertificate,
    bindDn: row.bindDn,
    bindPassword: row.bindPasswordEnc ? decryptSecret(row.bindPasswordEnc) : "",
    userBase: row.userBase,
    userFilter: row.userFilter || presetFor(row.type).userFilter,
    groupBase: row.groupBase,
    groupFilter: row.groupFilter || presetFor(row.type).groupFilter,
    attributeMap: parseMap(row.attributeMap),
    nestedGroups: row.nestedGroups,
  };
}

export async function isDirectoryEnabled(): Promise<boolean> {
  return (await loadRow()).enabled;
}

export function cronForInterval(minutes: number): string {
  if (minutes < 60) return `*/${minutes} * * * *`;
  const hours = Math.min(24, Math.max(1, Math.round(minutes / 60)));
  return hours === 24 ? "0 0 * * *" : `0 */${hours} * * *`;
}

export async function updateDirectoryConnection(
  input: DirectoryConnectionInput,
  actorId: string,
): Promise<DirectoryConnectionDto> {
  const before = await getDirectoryConnection();
  const data = {
    enabled: input.enabled,
    type: input.type,
    url: input.url,
    startTls: input.startTls,
    caCertificate: input.caCertificate?.trim() ? input.caCertificate : null,
    bindDn: input.bindDn,
    userBase: input.userBase,
    userFilter: input.userFilter,
    groupBase: input.groupBase,
    groupFilter: input.groupFilter,
    attributeMap: input.attributeMap as unknown as Prisma.InputJsonValue,
    nestedGroups: input.nestedGroups,
    syncIntervalMinutes: input.syncIntervalMinutes,
    updatedById: actorId,
    ...(input.bindPassword !== undefined
      ? { bindPasswordEnc: encryptSecret(input.bindPassword) }
      : {}),
  };

  await prisma.$transaction(async (tx) => {
    await tx.directoryConnection.upsert({
      where: { id: 1 },
      create: { id: 1, ...data },
      update: data,
    });
    await tx.jobSchedule.upsert({
      where: { key: "directory-sync" },
      create: {
        key: "directory-sync",
        jobType: "DIRECTORY_SYNC",
        cronExpression: cronForInterval(input.syncIntervalMinutes),
        timezone: "UTC",
        isEnabled: input.enabled,
      },
      update: {
        cronExpression: cronForInterval(input.syncIntervalMinutes),
        isEnabled: input.enabled,
      },
    });
    await writeAudit(
      {
        actorId,
        action: "DIRECTORY_CONNECTION_UPDATED",
        entityType: "DirectoryConnection",
        entityId: "1",
        metadata: {
          before: { ...before, caCertificate: undefined },
          after: {
            ...input,
            bindPassword: undefined,
            caCertificate: undefined,
          },
          passwordChanged: input.bindPassword !== undefined,
        } as unknown as Prisma.InputJsonObject,
      },
      tx,
    );
  });
  return getDirectoryConnection();
}

/**
 * The form points the test at a different server, service account or trust
 * anchor than the saved one and no password was typed: the stored bind
 * password is never sent anywhere but the target it was saved for.
 */
export class DirectoryPasswordRequiredError extends Error {}

function sameDirectoryTarget(
  input: DirectoryConnectionInput,
  stored: DirectoryConnectionConfig,
): boolean {
  const ca = (value: string | null) => value?.trim() ?? "";
  return (
    input.url.trim().toLowerCase() === stored.url.trim().toLowerCase() &&
    input.bindDn.trim().toLowerCase() === stored.bindDn.trim().toLowerCase() &&
    input.startTls === stored.startTls &&
    ca(input.caCertificate) === ca(stored.caCertificate)
  );
}

/** Builds a config from the (possibly unsaved) form, borrowing the stored password only while the target is unchanged. */
async function configFromInput(input?: DirectoryConnectionInput): Promise<{
  config: DirectoryConnectionConfig;
  storedPasswordUsed: boolean;
}> {
  const stored = await loadConnectionConfig();
  if (!input) {
    return { config: stored, storedPasswordUsed: stored.bindPassword !== "" };
  }
  let bindPassword = input.bindPassword ?? "";
  let storedPasswordUsed = false;
  if (input.bindPassword === undefined && stored.bindPassword !== "") {
    if (!sameDirectoryTarget(input, stored)) {
      throw new DirectoryPasswordRequiredError(
        "Sunucu adresi, Bind DN, StartTLS veya CA sertifikası değiştirildi: kayıtlı parola başka bir sunucuya gönderilmez. Testi yapmak için Bind parolasını yeniden girin.",
      );
    }
    bindPassword = stored.bindPassword;
    storedPasswordUsed = true;
  }
  return {
    config: {
      type: input.type,
      url: input.url,
      startTls: input.startTls,
      caCertificate: input.caCertificate?.trim() ? input.caCertificate : null,
      bindDn: input.bindDn,
      bindPassword,
      userBase: input.userBase,
      userFilter: input.userFilter,
      groupBase: input.groupBase,
      groupFilter: input.groupFilter,
      attributeMap: input.attributeMap,
      nestedGroups: input.nestedGroups,
    },
    storedPasswordUsed,
  };
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  users?: number;
  groups?: number;
  sampleUsers?: string[];
  warnings?: string[];
}

/** Binds, then reads what a sync would read (without writing anything). */
export async function testDirectoryConnection(
  input?: DirectoryConnectionInput,
  actorId?: string,
): Promise<ConnectionTestResult> {
  try {
    const { config: conn, storedPasswordUsed } = await configFromInput(input);
    if (!conn.url || !conn.bindDn) {
      return { ok: false, message: "Sunucu adresi ve Bind DN gerekli." };
    }
    // Recorded before connecting: the attempt matters even if it fails.
    // Never the password — only where it was (or was not) sent.
    if (actorId) {
      await writeAudit({
        actorId,
        action: "DIRECTORY_TEST_RUN",
        entityType: "DirectoryConnection",
        entityId: "1",
        metadata: {
          url: conn.url,
          bindDn: conn.bindDn,
          startTls: conn.startTls,
          storedPasswordUsed,
        },
      });
    }
    await checkConnection(conn);
    const snapshot = await fetchSnapshot(conn);
    return {
      ok: true,
      message: `Bağlantı başarılı: ${snapshot.users.length} kullanıcı, ${snapshot.groups.length} grup bulundu.`,
      users: snapshot.users.length,
      groups: snapshot.groups.length,
      sampleUsers: snapshot.users
        .slice(0, 5)
        .map((u) => `${u.displayName} <${u.email}>`),
      warnings: snapshot.warnings.slice(0, 20),
    };
  } catch (error) {
    if (error instanceof DirectoryUnavailableError) {
      return { ok: false, message: error.message };
    }
    throw error;
  }
}

export interface SyncRunDto {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  dryRun: boolean;
  trigger: string;
  status: "RUNNING" | "SUCCEEDED" | "FAILED";
  summary: SyncSummary | null;
  error: string | null;
}

function toRunDto(row: {
  id: bigint;
  startedAt: Date;
  finishedAt: Date | null;
  dryRun: boolean;
  trigger: string;
  status: "RUNNING" | "SUCCEEDED" | "FAILED";
  summary: Prisma.JsonValue | null;
  error: string | null;
}): SyncRunDto {
  return {
    id: row.id.toString(),
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    dryRun: row.dryRun,
    trigger: row.trigger,
    status: row.status,
    summary: row.summary as unknown as SyncSummary | null,
    error: row.error,
  };
}

export async function listSyncRuns(limit = 20): Promise<SyncRunDto[]> {
  const rows = await prisma.directorySyncRun.findMany({
    orderBy: { startedAt: "desc" },
    take: limit,
  });
  return rows.map(toRunDto);
}

export async function runDirectorySync(options: {
  dryRun: boolean;
  trigger: "manual" | "schedule";
  actorId?: string | null;
}): Promise<SyncRunDto> {
  const run = await prisma.directorySyncRun.create({
    data: {
      dryRun: options.dryRun,
      trigger: options.trigger,
      startedBy: options.actorId ?? undefined,
    },
  });
  try {
    const conn = await loadConnectionConfig();
    if (!conn.url)
      throw new DirectoryUnavailableError("Dizin bağlantısı tanımlı değil.");
    const snapshot = await fetchSnapshot(conn);
    const { summary } = await applySnapshot(snapshot, {
      dryRun: options.dryRun,
      actorId: options.actorId,
    });
    const done = await prisma.directorySyncRun.update({
      where: { id: run.id },
      data: {
        status: "SUCCEEDED",
        finishedAt: new Date(),
        summary: summary as unknown as Prisma.InputJsonObject,
      },
    });
    return toRunDto(done);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.directorySyncRun.update({
      where: { id: run.id },
      data: { status: "FAILED", finishedAt: new Date(), error: message },
    });
    throw error;
  }
}

export async function getSyncRun(id: string): Promise<SyncRunDto> {
  let key: bigint;
  try {
    key = BigInt(id);
  } catch {
    throw new NotFoundError();
  }
  const row = await prisma.directorySyncRun.findUnique({ where: { id: key } });
  if (!row) throw new NotFoundError();
  return toRunDto(row);
}
