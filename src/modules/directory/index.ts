/**
 * Active Directory / LDAP: connection settings, user and group sync, and
 * the bind used for LDAP login. Public surface of this module.
 */
export {
  directoryConnectionSchema,
  getDirectoryConnection,
  updateDirectoryConnection,
  testDirectoryConnection,
  DirectoryPasswordRequiredError,
  runDirectorySync,
  listSyncRuns,
  getSyncRun,
  isDirectoryEnabled,
  loadConnectionConfig,
  cronForInterval,
  type DirectoryConnectionDto,
  type DirectoryConnectionInput,
  type ConnectionTestResult,
  type SyncRunDto,
} from "./service";
export {
  applySnapshot,
  SyncSafetyError,
  SyncBusyError,
  type SyncSummary,
} from "./sync";
export { bindAsUser, fetchSnapshot, DirectoryUnavailableError } from "./client";
export {
  buildSnapshot,
  escapeFilterValue,
  guidBytesToUuid,
  mapGroup,
  mapUser,
  normalizeDn,
  type RawEntry,
} from "./mapping";
export { AD_PRESET, LDAP_PRESET, presetFor } from "./types";
export type {
  AttributeMap,
  DirectoryConnectionConfig,
  DirectorySnapshot,
  DirectoryUser,
  DirectoryGroup,
} from "./types";
