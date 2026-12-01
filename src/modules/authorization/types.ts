import type { PermissionKey } from "./permissions";

export type { PermissionKey };

/** Everything a policy decision needs about the acting user, resolved once per request. */
export interface AuthorizedUser {
  id: string;
  departmentId: string | null;
  permissions: ReadonlySet<PermissionKey>;
  groupIds: ReadonlySet<string>;
}

/**
 * The resource a policy-scoped permission decision needs, always loaded by
 * the caller before calling `can`/`assert`. Permissions with no resource
 * policy are grant-only; pass no resource for those. Course ownership
 * policies join this union in the content phase.
 */
export type PolicyResource = {
  kind: "course";
  ownerId: string;
  instructorIds: readonly string[];
};
