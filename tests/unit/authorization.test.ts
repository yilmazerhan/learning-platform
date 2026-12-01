import { describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  assert,
  can,
  serializeGrants,
  ForbiddenError,
  type AuthorizedUser,
  type PermissionKey,
} from "@/modules/authorization";

function user(...permissions: PermissionKey[]): AuthorizedUser {
  return {
    id: "u1",
    departmentId: null,
    permissions: new Set(permissions),
    groupIds: new Set(),
  };
}

describe("permission catalogue", () => {
  it("has unique keys", () => {
    const keys = PERMISSIONS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("gives every permission a screen category and an action", () => {
    for (const p of PERMISSIONS) {
      expect(p.category).toBeTruthy();
      expect(["view", "edit", "delete", "other"]).toContain(p.action);
    }
  });

  it("pairs every edit permission with a view permission on the same screen", () => {
    const keys = new Set(PERMISSIONS.map((p) => p.key));
    for (const p of PERMISSIONS.filter((p) => p.action === "edit")) {
      const view = p.key.replace(/_EDIT$/, "_VIEW") as PermissionKey;
      expect(keys.has(view)).toBe(true);
    }
  });
});

describe("can / assert", () => {
  it("allows a held permission", () => {
    expect(can(user("USER_VIEW"), "USER_VIEW")).toBe(true);
  });

  it("denies a permission that is not held", () => {
    expect(can(user("USER_VIEW"), "USER_EDIT")).toBe(false);
  });

  it("assert throws ForbiddenError when denied", () => {
    expect(() => assert(user(), "AUDIT_VIEW")).toThrow(ForbiddenError);
  });

  it("assert is silent when allowed", () => {
    expect(() => assert(user("AUDIT_VIEW"), "AUDIT_VIEW")).not.toThrow();
  });
});

describe("serializeGrants", () => {
  it("returns a boolean for every catalogue permission", () => {
    const grants = serializeGrants(user("USER_VIEW"));
    expect(Object.keys(grants).sort()).toEqual(
      PERMISSIONS.map((p) => p.key).sort(),
    );
    expect(grants.USER_VIEW).toBe(true);
    expect(grants.USER_EDIT).toBe(false);
  });
});
