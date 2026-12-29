/**
 * The only file that talks LDAP. Opens one connection per operation (sync
 * runs are minutes apart, logins are rare for 150 users), always over LDAPS
 * or StartTLS in production, and closes it again.
 */
import type { ConnectionOptions } from "node:tls";
import { Client, InvalidCredentialsError } from "ldapts";
import { config } from "@/server/config";
import {
  buildSnapshot,
  escapeFilterValue,
  mapGroup,
  mapUser,
  type RawEntry,
} from "./mapping";
import type {
  DirectoryConnectionConfig,
  DirectorySnapshot,
  DirectoryUser,
} from "./types";

const TIMEOUT_MS = 20_000;
const PAGE_SIZE = 500;

export class DirectoryUnavailableError extends Error {}

function tlsOptions(conn: DirectoryConnectionConfig): ConnectionOptions {
  return {
    ...(conn.caCertificate ? { ca: conn.caCertificate } : {}),
    rejectUnauthorized: config.LDAP_TLS_REJECT_UNAUTHORIZED,
  };
}

/** Plain `ldap://` without StartTLS sends the bind password in clear text: only allowed when explicitly opted into. */
function assertTransportIsSafe(conn: DirectoryConnectionConfig) {
  const plain = conn.url.toLowerCase().startsWith("ldap://") && !conn.startTls;
  if (plain && !config.ALLOW_INSECURE_LDAP) {
    throw new DirectoryUnavailableError(
      "Bağlantı şifrelenmemiş. ldaps:// kullanın ya da StartTLS'i açın.",
    );
  }
}

async function open(conn: DirectoryConnectionConfig): Promise<Client> {
  assertTransportIsSafe(conn);
  const client = new Client({
    url: conn.url,
    timeout: TIMEOUT_MS,
    connectTimeout: TIMEOUT_MS,
    // ldapts upgrades even an ldap:// connection to TLS when tlsOptions is
    // set, so they are passed only for ldaps:// (StartTLS gets its own below).
    ...(conn.url.toLowerCase().startsWith("ldaps://")
      ? { tlsOptions: tlsOptions(conn) }
      : {}),
  });
  try {
    if (conn.startTls && conn.url.toLowerCase().startsWith("ldap://")) {
      await client.startTLS(tlsOptions(conn));
    }
  } catch (error) {
    await client.unbind().catch(() => {});
    throw new DirectoryUnavailableError(explainLdapError(error));
  }
  return client;
}

export function explainLdapError(error: unknown): string {
  const err = error as { code?: string; message?: string; name?: string };
  if (error instanceof InvalidCredentialsError) {
    return "Servis hesabı kimlik bilgileri reddedildi. Bind DN ve parolayı kontrol edin.";
  }
  switch (err.code) {
    case "ECONNREFUSED":
      return "Dizin sunucusuna bağlanılamadı: bağlantı reddedildi. Adresi ve portu kontrol edin.";
    case "ETIMEDOUT":
      return "Dizin sunucusuna bağlanılamadı: zaman aşımı.";
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "Dizin sunucusu adresi çözümlenemedi.";
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
    case "CERT_HAS_EXPIRED":
      return "Dizin sunucusunun TLS sertifikası doğrulanamadı. CA sertifikasını ekleyin veya sertifikayı kontrol edin.";
    default:
      return `Dizin hatası: ${err.message ?? err.name ?? "bilinmeyen hata"}`;
  }
}

async function bindService(client: Client, conn: DirectoryConnectionConfig) {
  try {
    await client.bind(conn.bindDn, conn.bindPassword);
  } catch (error) {
    throw new DirectoryUnavailableError(explainLdapError(error));
  }
}

function userAttributes(map: DirectoryConnectionConfig["attributeMap"]) {
  return [
    map.userId,
    map.username,
    map.email,
    map.firstName,
    map.lastName,
    map.displayName,
    map.jobTitle,
    map.department,
    map.manager,
  ].filter(Boolean);
}

function groupAttributes(map: DirectoryConnectionConfig["attributeMap"]) {
  return [
    map.groupId,
    map.groupName,
    map.groupDescription,
    ...map.groupMemberDns,
    map.groupMemberUids,
  ].filter(Boolean);
}

/**
 * AD returns at most 1500 values of a multi-valued attribute per entry and
 * hands out the rest as `member;range=0-1499`; keep asking until `*`.
 */
async function followRanges(
  client: Client,
  entry: RawEntry,
  attribute: string,
): Promise<void> {
  const prefix = `${attribute.toLowerCase()};range=`;
  for (;;) {
    const key = Object.keys(entry).find((k) =>
      k.toLowerCase().startsWith(prefix),
    );
    if (!key) return;
    const range = key.slice(prefix.length);
    const [, end] = range.split("-");
    const raw = entry[key];
    const batch = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
    const existing = entry[attribute];
    entry[attribute] = [
      ...(Array.isArray(existing)
        ? existing
        : existing === undefined
          ? []
          : [existing]),
      ...batch,
    ] as string[];
    delete entry[key];
    if (end === "*") return;
    const next = Number(end) + 1;
    const { searchEntries } = await client.search(entry.dn, {
      scope: "base",
      attributes: [`${attribute};range=${next}-*`],
    });
    const follow = searchEntries[0] as RawEntry | undefined;
    if (!follow) return;
    for (const k of Object.keys(follow)) {
      if (k !== "dn") entry[k] = follow[k];
    }
  }
}

async function searchAll(
  client: Client,
  base: string,
  filter: string,
  attributes: string[],
  binaryAttributes: string[],
): Promise<RawEntry[]> {
  const { searchEntries } = await client.search(base, {
    scope: "sub",
    filter,
    attributes,
    explicitBufferAttributes: binaryAttributes,
    paged: { pageSize: PAGE_SIZE },
  });
  return searchEntries as unknown as RawEntry[];
}

export async function fetchSnapshot(
  conn: DirectoryConnectionConfig,
): Promise<DirectorySnapshot> {
  const client = await open(conn);
  const warnings: string[] = [];
  try {
    await bindService(client, conn);
    const map = conn.attributeMap;
    const binary = [
      ...(map.userIdIsBinaryGuid ? [map.userId] : []),
      ...(map.groupIdIsBinaryGuid ? [map.groupId] : []),
    ];

    let userEntries: RawEntry[];
    let groupEntries: RawEntry[];
    try {
      userEntries = await searchAll(
        client,
        conn.userBase,
        conn.userFilter,
        userAttributes(map),
        binary,
      );
      groupEntries = conn.groupBase
        ? await searchAll(
            client,
            conn.groupBase,
            conn.groupFilter,
            groupAttributes(map),
            binary,
          )
        : [];
      for (const entry of groupEntries) {
        for (const attribute of map.groupMemberDns) {
          await followRanges(client, entry, attribute);
        }
      }
    } catch (error) {
      throw new DirectoryUnavailableError(explainLdapError(error));
    }

    const users: DirectoryUser[] = [];
    for (const entry of userEntries) {
      const mapped = mapUser(entry, map);
      if (mapped.ok) users.push(mapped.value);
      else warnings.push(`Kullanıcı atlandı — ${mapped.reason}`);
    }
    const groups = [];
    for (const entry of groupEntries) {
      const mapped = mapGroup(entry, map);
      if (mapped.ok) groups.push(mapped.value);
      else warnings.push(`Grup atlandı — ${mapped.reason}`);
    }
    return buildSnapshot(users, groups, conn.nestedGroups, warnings);
  } finally {
    await client.unbind().catch(() => {});
  }
}

/** Binds with the service account only, to prove the connection and credentials work. */
export async function checkConnection(
  conn: DirectoryConnectionConfig,
): Promise<void> {
  const client = await open(conn);
  try {
    await bindService(client, conn);
  } finally {
    await client.unbind().catch(() => {});
  }
}

export type BindOutcome =
  | { ok: true }
  | {
      ok: false;
      reason: "INVALID_CREDENTIALS" | "NOT_FOUND" | "IDENTITY_MISMATCH";
    };

/**
 * LDAP-bind login: find the user's DN with the service account, check it is
 * the same directory object LMS knows (immutable id, not just a name that
 * could have been reused), then bind as that DN with the typed password.
 * The password is passed straight to the directory; it is never stored,
 * logged, or compared locally.
 */
export async function bindAsUser(
  conn: DirectoryConnectionConfig,
  username: string,
  expectedExternalId: string,
  password: string,
): Promise<BindOutcome> {
  if (password === "") return { ok: false, reason: "INVALID_CREDENTIALS" }; // empty = anonymous bind in LDAP
  const map = conn.attributeMap;
  const lookup = await open(conn);
  let dn: string;
  try {
    await bindService(lookup, conn);
    const entries = await searchAll(
      lookup,
      conn.userBase,
      `(&${conn.userFilter}(${map.username}=${escapeFilterValue(username)}))`,
      userAttributes(map),
      map.userIdIsBinaryGuid ? [map.userId] : [],
    );
    if (entries.length !== 1) return { ok: false, reason: "NOT_FOUND" };
    const mapped = mapUser(entries[0], map);
    if (!mapped.ok || mapped.value.externalId !== expectedExternalId) {
      return { ok: false, reason: "IDENTITY_MISMATCH" };
    }
    dn = entries[0].dn;
  } catch (error) {
    if (error instanceof DirectoryUnavailableError) throw error;
    throw new DirectoryUnavailableError(explainLdapError(error));
  } finally {
    await lookup.unbind().catch(() => {});
  }

  const client = await open(conn);
  try {
    await client.bind(dn, password);
    return { ok: true };
  } catch (error) {
    if (error instanceof InvalidCredentialsError) {
      return { ok: false, reason: "INVALID_CREDENTIALS" };
    }
    throw new DirectoryUnavailableError(explainLdapError(error));
  } finally {
    await client.unbind().catch(() => {});
  }
}
