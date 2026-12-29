import { describe, expect, it } from "vitest";
import {
  buildSnapshot,
  escapeFilterValue,
  guidBytesToUuid,
  mapGroup,
  mapUser,
  normalizeDn,
  AD_PRESET,
  LDAP_PRESET,
  type RawEntry,
} from "@/modules/directory";
import type { DirectoryGroup, DirectoryUser } from "@/modules/directory";

describe("escapeFilterValue (RFC 4515)", () => {
  it("escapes the characters that change a filter's meaning", () => {
    expect(escapeFilterValue("a*b(c)d\\e")).toBe("a\\2ab\\28c\\29d\\5ce");
    expect(escapeFilterValue("x\0y")).toBe("x\\00y");
  });

  it("neutralises a filter-injection attempt", () => {
    const evil = "admin)(|(uid=*";
    const escaped = escapeFilterValue(evil);
    expect(escaped).not.toMatch(/[()*]/);
  });

  it("leaves ordinary and Turkish text alone", () => {
    expect(escapeFilterValue("şule.yıldız")).toBe("şule.yıldız");
  });
});

describe("normalizeDn", () => {
  it("ignores case and spacing around separators", () => {
    expect(normalizeDn("CN=Ali Veli, OU=Users , DC=corp,DC=local")).toBe(
      normalizeDn("cn=ali veli,ou=users,dc=corp,dc=local"),
    );
  });
});

describe("guidBytesToUuid (AD objectGUID byte order)", () => {
  it("undoes the mixed-endian layout", () => {
    // AD stores 33221100-5544-7766-8899-aabbccddeeff as 00 11 22 33 44 55 66 77 88 99 aa bb cc dd ee ff
    const bytes = Buffer.from("00112233445566778899aabbccddeeff", "hex");
    expect(guidBytesToUuid(bytes)).toBe("33221100-5544-7766-8899-aabbccddeeff");
  });

  it("rejects anything that is not 16 bytes", () => {
    expect(() => guidBytesToUuid(Buffer.alloc(8))).toThrow();
  });
});

describe("mapUser", () => {
  const adEntry: RawEntry = {
    dn: "CN=Ayşe Yılmaz,OU=Staff,DC=corp,DC=local",
    objectGUID: Buffer.from("00112233445566778899aabbccddeeff", "hex"),
    sAMAccountName: "ayilmaz",
    mail: "Ayse.Yilmaz@Corp.Local",
    givenName: "Ayşe",
    sn: "Yılmaz",
    displayName: "Ayşe Yılmaz",
    title: "Uzman",
    department: "Bilgi Güvenliği",
    manager: "CN=Mehmet Kaya,OU=Staff,DC=corp,DC=local",
  };

  it("maps an Active Directory entry", () => {
    const result = mapUser(adEntry, AD_PRESET.attributeMap);
    expect(result).toMatchObject({
      ok: true,
      value: {
        externalId: "33221100-5544-7766-8899-aabbccddeeff",
        username: "ayilmaz",
        email: "ayse.yilmaz@corp.local",
        department: "Bilgi Güvenliği",
        managerDn: "CN=Mehmet Kaya,OU=Staff,DC=corp,DC=local",
      },
    });
  });

  it("maps a generic LDAP entry with entryUUID and attribute names in any case", () => {
    const result = mapUser(
      {
        dn: "uid=ali,ou=people,dc=x",
        entryuuid: "ABCDEF00-1111-2222-3333-444444444444",
        UID: "ali",
        mail: "ali@x.com",
        cn: "Ali Veli",
        sn: "Veli",
      },
      LDAP_PRESET.attributeMap,
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        externalId: "abcdef00-1111-2222-3333-444444444444",
        displayName: "Ali Veli",
        firstName: "Ali Veli",
      },
    });
  });

  it("skips an entry without an e-mail, saying why", () => {
    const { mail: _mail, ...rest } = adEntry;
    void _mail;
    const result = mapUser(rest as RawEntry, AD_PRESET.attributeMap);
    expect(result).toMatchObject({ ok: false });
    expect(result.ok === false && result.reason).toContain("mail");
  });

  it("skips an entry with a non-binary objectGUID", () => {
    const result = mapUser(
      { ...adEntry, objectGUID: "not-binary" },
      AD_PRESET.attributeMap,
    );
    expect(result.ok).toBe(false);
  });
});

describe("mapGroup", () => {
  it("collects member DNs from every configured attribute and memberUid values", () => {
    const result = mapGroup(
      {
        dn: "cn=eg,ou=groups,dc=x",
        entryUUID: "g1",
        cn: "Eğitmenler",
        member: ["uid=a,dc=x"],
        uniqueMember: ["uid=b,dc=x"],
        memberUid: ["c"],
      },
      LDAP_PRESET.attributeMap,
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        name: "Eğitmenler",
        memberDns: ["uid=a,dc=x", "uid=b,dc=x"],
        memberUids: ["c"],
      },
    });
  });
});

function user(id: string, dn: string, username = id): DirectoryUser {
  return {
    externalId: id,
    dn,
    username,
    email: `${id}@x.com`,
    firstName: id,
    lastName: "",
    displayName: id,
    jobTitle: null,
    department: null,
    managerDn: null,
  };
}

function group(
  id: string,
  dn: string,
  memberDns: string[],
  memberUids: string[] = [],
): DirectoryGroup {
  return {
    externalId: id,
    dn,
    name: id,
    description: null,
    memberDns,
    memberUids,
  };
}

/** The member ids of one group in a snapshot; fails loudly if the group is absent. */
function members(snap: ReturnType<typeof buildSnapshot>, id: string): string[] {
  const found = snap.groups.find((g) => g.externalId === id);
  if (!found) throw new Error(`group ${id} missing from snapshot`);
  return [...found.memberExternalIds].sort();
}

describe("buildSnapshot membership", () => {
  const users = [
    user("u1", "uid=u1,dc=x"),
    user("u2", "uid=u2,dc=x"),
    user("u3", "uid=u3,dc=x", "three"),
  ];

  it("resolves direct members by DN, case-insensitively, and by memberUid", () => {
    const snap = buildSnapshot(
      users,
      [group("g1", "cn=g1,dc=x", ["UID=U1, DC=x"], ["three"])],
      false,
    );
    expect(snap.groups[0].memberExternalIds.sort()).toEqual(["u1", "u3"]);
  });

  it("includes members of nested groups when nesting is on, not when off", () => {
    const groups = [
      group("parent", "cn=parent,dc=x", ["cn=child,dc=x", "uid=u1,dc=x"]),
      group("child", "cn=child,dc=x", ["uid=u2,dc=x"]),
    ];
    const nested = buildSnapshot(users, groups, true);
    const flat = buildSnapshot(users, groups, false);
    expect(members(nested, "parent")).toEqual(["u1", "u2"]);
    expect(members(flat, "parent")).toEqual(["u1"]);
    expect(members(nested, "child")).toEqual(["u2"]);
  });

  it("survives a membership cycle", () => {
    const groups = [
      group("a", "cn=a,dc=x", ["cn=b,dc=x", "uid=u1,dc=x"]),
      group("b", "cn=b,dc=x", ["cn=a,dc=x", "uid=u2,dc=x"]),
    ];
    const snap = buildSnapshot(users, groups, true);
    expect(members(snap, "a")).toEqual(["u1", "u2"]);
    expect(members(snap, "b")).toEqual(["u1", "u2"]);
  });

  it("ignores members that are not in the user set", () => {
    const snap = buildSnapshot(
      users,
      [group("g", "cn=g,dc=x", ["uid=ghost,dc=x"])],
      true,
    );
    expect(snap.groups[0].memberExternalIds).toEqual([]);
  });
});
