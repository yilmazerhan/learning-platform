/** Certificates: issuing, download, register, revocation, verification. Public surface. */
export {
  getTemplate,
  issueCertificate,
  listCertificates,
  listMyCertificates,
  newCertificateNumber,
  openCertificate,
  reconcileCertificates,
  renderTemplatePreview,
  revokeCertificate,
  updateTemplate,
  verifyCertificate,
  type CertificateDto,
  type VerificationDto,
} from "./service";
export { capitalizeName, fillBody, wrap } from "./render";
export {
  revokeSchema,
  templateSchema,
  type RevokeInput,
  type TemplateInput,
} from "./validation";
export {
  MAX_BACKGROUND_BYTES,
  getBackgroundInfo,
  removeBackground,
  setBackground,
  type BackgroundInfoDto,
} from "./background";
