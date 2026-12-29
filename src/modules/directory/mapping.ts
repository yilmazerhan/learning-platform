/**
 * Pure functions: raw LDAP entries in, mapped users/groups out, plus
 * membership resolution. No I/O, so every rule here is unit-testable
 * without a directory server.
 */
import type {
  AttributeMap,
  DirectoryGroup,
  DirectorySnapshot,
  DirectoryUser,
} from "./types";

/** An LDAP entry as `ldapts` returns it: attribute values may be strings or Buffers. */
export type RawEntry = { dn: string } & Record<
  string,
  string | Buffer | string[] | Buffer[] | undefined
>;

/** RFC 4515 §3: escape the characters that would change a filter's meaning. */
export function escapeFilterValue(value: string): string {
  return value.replace(
    /[\\*()\0]/g,
    (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}

/** Case- and whitespace-insensitive DN key, for matching member DNs to entries. */
export function normalizeDn(dn: string): string {
  return dn
    .trim()
    .toLowerCase()
    .replace(/\s*,\s*/g, ",")
    .replace(/\s*=\s*/g, "=");
}

/** AD stores objectGUID as 16 raw bytes with the first three groups little-endian. */
export function guidBytesToUuid(bytes: Buffer): string {
  if (bytes.length !== 16) throw new Error("A GUID is 16 bytes.");
  const hex = bytes.toString("hex");
  const swap = (s: string) => (s.match(/../g) ?? []).reverse().join("");
  return [
    swap(hex.slice(0, 8)),
    swap(hex.slice(8, 12)),
    swap(hex.slice(12, 16)),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

function values(entry: RawEntry, attribute: string): Array<string | Buffer> {
  if (!attribute) return [];
  const key = Object.keys(entry).find(
    (k) => k.toLowerCase() === attribute.toLowerCase(),
  );
  if (!key) return [];
  const raw = entry[key];
  if (raw === undefined) return [];
  return Array.isArray(raw) ? [...raw] : [raw];
}

function text(entry: RawEntry, attribute: string): string | null {
  const [first] = values(entry, attribute);
  if (first === undefined) return null;
  const s = (typeof first === "string" ? first : first.toString("utf8")).trim();
  return s === "" ? null : s;
}

function identifier(
  entry: RawEntry,
  attribute: string,
  binaryGuid: boolean,
): string | null {
  const [first] = values(entry, attribute);
  if (first === undefined) return null;
  if (binaryGuid) {
    return Buffer.isBuffer(first) ? guidBytesToUuid(first) : null;
  }
  const s = (typeof first === "string" ? first : first.toString("utf8")).trim();
  return s === "" ? null : s.toLowerCase();
}

export type MapResult<T> =
  { ok: true; value: T } | { ok: false; reason: string };

export function mapUser(
  entry: RawEntry,
  map: AttributeMap,
): MapResult<DirectoryUser> {
  const externalId = identifier(entry, map.userId, map.userIdIsBinaryGuid);
  if (!externalId) {
    return { ok: false, reason: `${entry.dn}: ${map.userId} eksik` };
  }
  const username = text(entry, map.username);
  if (!username) {
    return { ok: false, reason: `${entry.dn}: ${map.username} eksik` };
  }
  const email = text(entry, map.email)?.toLowerCase();
  if (!email || !email.includes("@")) {
    return {
      ok: false,
      reason: `${entry.dn}: ${map.email} eksik veya geçersiz`,
    };
  }
  const firstName = text(entry, map.firstName) ?? "";
  const lastName = text(entry, map.lastName) ?? "";
  const displayName =
    text(entry, map.displayName) ??
    (`${firstName} ${lastName}`.trim() || username);
  return {
    ok: true,
    value: {
      externalId,
      dn: entry.dn,
      username,
      email,
      firstName: firstName || displayName,
      lastName,
      displayName,
      jobTitle: text(entry, map.jobTitle),
      department: text(entry, map.department),
      managerDn: map.manager ? text(entry, map.manager) : null,
    },
  };
}

export function mapGroup(
  entry: RawEntry,
  map: AttributeMap,
): MapResult<DirectoryGroup> {
  const externalId = identifier(entry, map.groupId, map.groupIdIsBinaryGuid);
  if (!externalId) {
    return { ok: false, reason: `${entry.dn}: ${map.groupId} eksik` };
  }
  const name = text(entry, map.groupName);
  if (!name) {
    return { ok: false, reason: `${entry.dn}: ${map.groupName} eksik` };
  }
  const str = (v: string | Buffer) =>
    (typeof v === "string" ? v : v.toString("utf8")).trim();
  return {
    ok: true,
    value: {
      externalId,
      dn: entry.dn,
      name,
      description: text(entry, map.groupDescription),
      memberDns: map.groupMemberDns.flatMap((a) => values(entry, a).map(str)),
      memberUids: values(entry, map.groupMemberUids).map(str),
    },
  };
}

/**
 * Turns mapped users and groups into a snapshot with each group's complete
 * member list. With `nested`, a user is also a member of every group that
 * (transitively) contains one of their groups; cycles are tolerated.
 */
export function buildSnapshot(
  users: DirectoryUser[],
  groups: DirectoryGroup[],
  nested: boolean,
  warnings: string[] = [],
): DirectorySnapshot {
  const userByDn = new Map(users.map((u) => [normalizeDn(u.dn), u]));
  const userByUsername = new Map(
    users.map((u) => [u.username.toLowerCase(), u]),
  );
  const groupByDn = new Map(groups.map((g) => [normalizeDn(g.dn), g]));

  const directUsers = new Map<string, Set<string>>();
  const childGroups = new Map<string, Set<string>>();
  for (const group of groups) {
    const members = new Set<string>();
    const children = new Set<string>();
    for (const dn of group.memberDns) {
      const key = normalizeDn(dn);
      const user = userByDn.get(key);
      if (user) members.add(user.externalId);
      const child = groupByDn.get(key);
      if (child && child.externalId !== group.externalId) {
        children.add(child.externalId);
      }
    }
    for (const uid of group.memberUids) {
      const user = userByUsername.get(uid.toLowerCase());
      if (user) members.add(user.externalId);
    }
    directUsers.set(group.externalId, members);
    childGroups.set(group.externalId, children);
  }

  const resolve = (groupId: string, seen: Set<string>): Set<string> => {
    if (seen.has(groupId)) return new Set();
    seen.add(groupId);
    const result = new Set(directUsers.get(groupId) ?? []);
    if (nested) {
      for (const child of childGroups.get(groupId) ?? []) {
        for (const id of resolve(child, seen)) result.add(id);
      }
    }
    return result;
  };

  return {
    users,
    groups: groups.map((g) => ({
      ...g,
      memberExternalIds: [...resolve(g.externalId, new Set())],
    })),
    warnings,
  };
}
