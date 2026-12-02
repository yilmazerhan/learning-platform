/** Certificates: issuing, download, register, revocation, verification. Public surface. */
export {
  getTemplate,
  issueCertificate,
  listCertificates,
  listMyCertificates,
  newCertificateNumber,
  openCertificate,
  revokeCertificate,
  updateTemplate,
  verifyCertificate,
  type CertificateDto,
  type VerificationDto,
} from "./service";
export { fillBody, wrap } from "./render";
export {
  revokeSchema,
  templateSchema,
  type RevokeInput,
  type TemplateInput,
} from "./validation";
