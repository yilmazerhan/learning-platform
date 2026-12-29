/**
 * User, role, group and department administration —
 * IMPLEMENTATION_PLAN.md Phase 21, API.md's `/api/v1/users`,
 * `/departments`, `/groups`, `/admin/roles`, `/admin/permissions`.
 *
 * Public surface of this module. Other modules and route handlers import
 * from here — never from a file inside this directory directly. See
 * ARCHITECTURE.md §2 (module rules) for the boundary contract.
 */
export {
  getSystemMetrics,
  type DiskDto,
  type SystemMetricsDto,
} from "./system-metrics";
export {
  listUsers,
  getUserDetail,
  createUser,
  updateUser,
  setUserEnabled,
  assignRole,
  removeRole,
  adminResetPassword,
  listUserSessions,
  revokeAllSessionsForUser,
  type UserSummaryDto,
  type ListUsersFilters,
  type AdminSessionDto,
} from "./users";
export {
  listRoles,
  listPermissions,
  createRole,
  updateRolePermissions,
  type RoleDto,
} from "./roles";
// NB: CreateRoleInput is exported once below, from ./validation.
export {
  listGroups,
  createGroup,
  updateGroup,
  listGroupMembers,
  addGroupMember,
  removeGroupMember,
  setGroupRoles,
  previewGroupRoleApplication,
  applyGroupRoles,
  type ApplyMode,
  type RoleApplicationPreviewDto,
  type RoleApplicationResultDto,
  type GroupDto,
  type GroupMemberDto,
} from "./groups";
export {
  listDepartments,
  createDepartment,
  updateDepartment,
  type DepartmentDto,
} from "./departments";
export {
  listEmailTemplates,
  updateEmailTemplate,
  previewEmailTemplate,
  listEmailLogs,
  type EmailTemplatePreviewDto,
} from "./email";
export {
  listJobs,
  getJob,
  retryJob,
  cancelJob,
  listJobSchedules,
  updateJobSchedule,
  runJobScheduleNow,
  type ListJobsFilters,
} from "./jobs";
export {
  listAuditLogs,
  listAuditLogsForExport,
  type AuditLogFilters,
} from "./audit";
export {
  listNotificationVolumeSummary,
  type NotificationVolumeSummary,
} from "./notifications";
export {
  listSystemSettings,
  updateSystemSetting,
  type SystemSettingDto,
} from "./settings";
export {
  createUserSchema,
  updateUserSchema,
  assignRoleSchema,
  adminResetPasswordSchema,
  createRoleSchema,
  updateRolePermissionsSchema,
  groupSchema,
  updateGroupSchema,
  groupMemberSchema,
  departmentSchema,
  updateDepartmentSchema,
  approvalRuleSchema,
  updateApprovalRuleSchema,
  slaPolicySchema,
  updateSlaPolicySchema,
  emailTemplateSchema,
  emailTemplatePreviewSchema,
  retentionPolicySchema,
  retentionRunSchema,
  jobScheduleUpdateSchema,
  systemSettingSchema,
  type CreateUserInput,
  type UpdateUserInput,
  type AssignRoleInput,
  type AdminResetPasswordInput,
  type CreateRoleInput,
  type UpdateRolePermissionsInput,
  type GroupInput,
  type UpdateGroupInput,
  type GroupMemberInput,
  type DepartmentInput,
  type UpdateDepartmentInput,
  type ApprovalRuleInput,
  type UpdateApprovalRuleInput,
  type SlaPolicyInput,
  type UpdateSlaPolicyInput,
  type EmailTemplateInput,
  type EmailTemplatePreviewInput,
  type RetentionPolicyInput,
  type RetentionRunInput,
  type JobScheduleUpdateInput,
  type SystemSettingInput,
} from "./validation";
