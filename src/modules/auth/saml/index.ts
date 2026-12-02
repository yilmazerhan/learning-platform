/**
 * Microsoft Entra ID SAML 2.0 service-provider logic. See AUTHENTICATION.md §3.
 *
 * Public surface of this module. Other modules and route handlers import
 * from here — never from a file inside this directory directly. See
 * ARCHITECTURE.md §2 (module rules) for the boundary contract.
 */
export { buildLoginRedirectUrl, generateSpMetadata } from "./client";
export { SAML_BINDING_COOKIE, samlBindingCookieAttributes } from "./binding";
export { processSamlAcs, type SamlAcsInput, type SamlAcsResult } from "./acs";
export {
  SamlDisabledError,
  SamlRejectedError,
  type SamlRejectionReason,
} from "./errors";
export { sweepExpiredReplayGuards } from "./replay-guard";
