import type { DirectoryType } from "@/generated/prisma/client";

/** Which directory attribute feeds which field. Presets exist for Active Directory and generic LDAP (OpenLDAP, FreeIPA). */
export interface AttributeMap {
  /** Immutable identifier: `objectGUID` (AD) or `entryUUID` (LDAP, RFC 4530). */
  userId: string;
  /** True for AD's binary objectGUID, which needs its mixed-endian byte order undone. */
  userIdIsBinaryGuid: boolean;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  displayName: string;
  jobTitle: string;
  department: string;
  /** Attribute holding the manager's DN; empty to skip. */
  manager: string;
  groupId: string;
  groupIdIsBinaryGuid: boolean;
  groupName: string;
  groupDescription: string;
  /** Attributes whose values are member DNs (`member`, `uniqueMember`). */
  groupMemberDns: string[];
  /** Attribute whose values are member usernames (`memberUid`); empty to skip. */
  groupMemberUids: string;
}

export interface DirectoryConnectionConfig {
  type: DirectoryType;
  url: string;
  startTls: boolean;
  caCertificate: string | null;
  bindDn: string;
  bindPassword: string;
  userBase: string;
  userFilter: string;
  groupBase: string;
  groupFilter: string;
  attributeMap: AttributeMap;
  nestedGroups: boolean;
}

export interface DirectoryUser {
  externalId: string;
  dn: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  displayName: string;
  jobTitle: string | null;
  department: string | null;
  managerDn: string | null;
}

export interface DirectoryGroup {
  externalId: string;
  dn: string;
  name: string;
  description: string | null;
  memberDns: string[];
  memberUids: string[];
}

/** Everything one sync needs, already mapped and with nested membership resolved. */
export interface DirectorySnapshot {
  users: DirectoryUser[];
  groups: Array<DirectoryGroup & { memberExternalIds: string[] }>;
  warnings: string[];
}

export const AD_PRESET = {
  type: "AD" as const,
  startTls: false,
  userFilter:
    "(&(objectCategory=person)(objectClass=user)(!(userAccountControl:1.2.840.113556.1.4.803:=2)))",
  groupFilter: "(objectClass=group)",
  nestedGroups: true,
  attributeMap: {
    userId: "objectGUID",
    userIdIsBinaryGuid: true,
    username: "sAMAccountName",
    email: "mail",
    firstName: "givenName",
    lastName: "sn",
    displayName: "displayName",
    jobTitle: "title",
    department: "department",
    manager: "manager",
    groupId: "objectGUID",
    groupIdIsBinaryGuid: true,
    groupName: "cn",
    groupDescription: "description",
    groupMemberDns: ["member"],
    groupMemberUids: "",
  } satisfies AttributeMap,
};

export const LDAP_PRESET = {
  type: "LDAP" as const,
  startTls: false,
  userFilter: "(objectClass=inetOrgPerson)",
  groupFilter:
    "(|(objectClass=groupOfNames)(objectClass=groupOfUniqueNames)(objectClass=posixGroup))",
  nestedGroups: true,
  attributeMap: {
    userId: "entryUUID",
    userIdIsBinaryGuid: false,
    username: "uid",
    email: "mail",
    firstName: "givenName",
    lastName: "sn",
    displayName: "cn",
    jobTitle: "title",
    department: "departmentNumber",
    manager: "manager",
    groupId: "entryUUID",
    groupIdIsBinaryGuid: false,
    groupName: "cn",
    groupDescription: "description",
    groupMemberDns: ["member", "uniqueMember"],
    groupMemberUids: "memberUid",
  } satisfies AttributeMap,
};

export function presetFor(type: DirectoryType) {
  return type === "AD" ? AD_PRESET : LDAP_PRESET;
}
