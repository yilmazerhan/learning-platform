/**
 * The permission catalogue — AUTHENTICATION.md. Single source of truth:
 * `prisma/lib/bootstrap-system-data.ts` seeds the `Permission` table from
 * this array. A permission is a screen plus an action (view, edit,
 * delete) or a screen-independent action (`other`), which is what the
 * role matrix in Administration edits.
 */

export type PermissionAction = "view" | "edit" | "delete" | "other";

export const PERMISSIONS = [
  {
    key: "USER_VIEW",
    category: "users",
    action: "view",
    description: "View users",
  },
  {
    key: "USER_EDIT",
    category: "users",
    action: "edit",
    description: "Create and edit users, roles and sessions",
  },
  {
    key: "USER_DELETE",
    category: "users",
    action: "delete",
    description: "Deactivate users",
  },
  {
    key: "ROLE_VIEW",
    category: "roles",
    action: "view",
    description: "View roles and the permission matrix",
  },
  {
    key: "ROLE_EDIT",
    category: "roles",
    action: "edit",
    description: "Edit roles and the permission matrix",
  },
  {
    key: "GROUP_VIEW",
    category: "groups",
    action: "view",
    description: "View groups",
  },
  {
    key: "GROUP_EDIT",
    category: "groups",
    action: "edit",
    description: "Edit groups and their roles",
  },
  {
    key: "DEPARTMENT_VIEW",
    category: "departments",
    action: "view",
    description: "View departments",
  },
  {
    key: "DEPARTMENT_EDIT",
    category: "departments",
    action: "edit",
    description: "Edit departments",
  },
  {
    key: "COURSE_VIEW",
    category: "courses",
    action: "view",
    description: "Open the course builder and see the courses you teach",
  },
  {
    key: "COURSE_EDIT",
    category: "courses",
    action: "edit",
    description: "Create courses and edit the ones you own or co-teach",
  },
  {
    key: "COURSE_DELETE",
    category: "courses",
    action: "delete",
    description: "Delete or archive courses you own",
  },
  {
    key: "COURSE_MANAGE_ALL",
    category: "courses",
    action: "other",
    description: "Edit, delete and archive any course, not only your own",
  },
  {
    key: "COURSE_REVIEW",
    category: "courses",
    action: "other",
    description:
      "Approve a course version for publishing, or send it back with changes requested",
  },
  {
    key: "ENROLLMENT_ASSIGN",
    category: "assignments",
    action: "edit",
    description:
      "Assign courses to people (with a due date) and cancel those assignments",
  },
  {
    key: "DIRECTORY_VIEW",
    category: "directory",
    action: "view",
    description:
      "View the directory connection, sync history and login methods",
  },
  {
    key: "DIRECTORY_EDIT",
    category: "directory",
    action: "edit",
    description:
      "Edit the directory connection, run syncs, switch login methods",
  },
  {
    key: "SETTINGS_VIEW",
    category: "settings",
    action: "view",
    description: "View platform settings (name, logo, SSL certificate, email)",
  },
  {
    key: "SETTINGS_EDIT",
    category: "settings",
    action: "edit",
    description:
      "Change platform settings (name, logo, SSL certificate, email)",
  },
  {
    key: "JOB_VIEW",
    category: "jobs",
    action: "view",
    description: "View background jobs",
  },
  {
    key: "JOB_EDIT",
    category: "jobs",
    action: "edit",
    description: "Retry and cancel background jobs",
  },
  {
    key: "AUDIT_VIEW",
    category: "audit",
    action: "view",
    description: "View the audit log",
  },
  {
    key: "REPORT_VIEW",
    category: "reports",
    action: "view",
    description: "View reports",
  },
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number]["key"];
