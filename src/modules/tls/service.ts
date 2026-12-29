/**
 * TLS certificate management — Administration -> TLS Certificate.
 * `scripts/install.sh` generates a self-signed placeholder certificate on
 * first install so HTTPS works immediately; this module is how an admin
 * later replaces it with a real one, without touching the server. See
 * DEPLOYMENT.md §6 for how nginx picks up the new files.
 */
import * as crypto from "node:crypto";
import * as net from "node:net";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "@/server/config";
import { prisma } from "@/server/db";
import { FileRejectedError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";
import { parseServerCertificateJks } from "./jks";

const CERT_FILENAME = "server.crt";
const KEY_FILENAME = "server.key";
const AUDIT_ACTION = "TLS_CERTIFICATE_UPLOADED";

interface UploadHistory {
  lastUploadedAt: string | null;
  lastUploadedBy: string | null;
}

export type CertificateInfoDto =
  | ({ present: true } & UploadHistory & {
        subject: string;
        issuer: string;
        validFrom: string;
        validTo: string;
        fingerprint: string;
        isSelfSigned: boolean;
      })
  | ({ present: false } & UploadHistory);

async function readCurrentX509(): Promise<crypto.X509Certificate | null> {
  try {
    const pem = await readFile(
      path.join(config.TLS_CERT_DIR, CERT_FILENAME),
      "utf8",
    );
    return new crypto.X509Certificate(pem);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function getCurrentCertificate(): Promise<CertificateInfoDto> {
  const x509 = await readCurrentX509();
  const lastUpload = await prisma.auditLog.findFirst({
    where: { action: AUDIT_ACTION },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, actorEmail: true },
  });

  if (!x509) {
    return {
      present: false,
      lastUploadedAt: lastUpload?.createdAt.toISOString() ?? null,
      lastUploadedBy: lastUpload?.actorEmail ?? null,
    };
  }

  return {
    present: true,
    subject: x509.subject,
    issuer: x509.issuer,
    validFrom: new Date(x509.validFrom).toISOString(),
    validTo: new Date(x509.validTo).toISOString(),
    fingerprint: x509.fingerprint256,
    isSelfSigned: x509.subject === x509.issuer,
    lastUploadedAt: lastUpload?.createdAt.toISOString() ?? null,
    lastUploadedBy: lastUpload?.actorEmail ?? null,
  };
}

/**
 * Rejects a certificate that would break HTTPS the moment Nginx reloaded it:
 * a private key that does not belong to it, an expired or not-yet-valid
 * certificate, or one that does not cover the platform's host name.
 */
export function assertUsableCertificate(certPem: string, keyPem: string): void {
  let x509: crypto.X509Certificate;
  try {
    x509 = new crypto.X509Certificate(certPem);
  } catch {
    throw new FileRejectedError(
      "Anahtar deposundaki sertifika okunamadı.",
      "UPLOAD_FAILED",
    );
  }

  let matches = false;
  try {
    matches = x509.checkPrivateKey(crypto.createPrivateKey(keyPem));
  } catch {
    matches = false;
  }
  if (!matches) {
    throw new FileRejectedError(
      "Özel anahtar bu sertifikaya ait değil.",
      "UPLOAD_FAILED",
    );
  }

  const now = Date.now();
  if (new Date(x509.validTo).getTime() < now) {
    throw new FileRejectedError("Sertifikanın süresi dolmuş.", "UPLOAD_FAILED");
  }
  if (new Date(x509.validFrom).getTime() > now) {
    throw new FileRejectedError(
      "Sertifika henüz geçerli değil.",
      "UPLOAD_FAILED",
    );
  }

  const host = new URL(config.APP_URL).hostname;
  const covers =
    net.isIP(host) !== 0
      ? x509.checkIP(host) !== undefined
      : x509.checkHost(host) !== undefined;
  if (!covers) {
    throw new FileRejectedError(
      `Sertifika ${host} alan adını kapsamıyor.`,
      "UPLOAD_FAILED",
    );
  }
}

/** Serialises certificate uploads within this process. */
let uploadLock: Promise<void> = Promise.resolve();

export async function uploadCertificate(params: {
  fileBuffer: Buffer;
  keystorePassword: string;
  keyPassword?: string;
  actorId: string;
  actorEmail: string;
}): Promise<CertificateInfoDto> {
  const { certPem, keyPem, alias } = parseServerCertificateJks(
    params.fileBuffer,
    params.keystorePassword,
    params.keyPassword,
  );

  assertUsableCertificate(certPem, keyPem);

  const certPath = path.join(config.TLS_CERT_DIR, CERT_FILENAME);
  const keyPath = path.join(config.TLS_CERT_DIR, KEY_FILENAME);
  // Unique temp names, created with their final mode (`wx` = never reuse a
  // leftover file) so the private key is never readable by anyone else, not
  // even for an instant. One upload at a time per process: two interleaved
  // uploads must not leave certificate A next to key B.
  const suffix = `${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  const certTmp = `${certPath}.${suffix}`;
  const keyTmp = `${keyPath}.${suffix}`;

  // Write both to temp files first, then rename into place (same
  // filesystem, so `rename` is atomic) — nginx's reload watcher
  // (DEPLOYMENT.md §6) must never see a half-written key or a key that
  // doesn't match the certificate it reloaded.
  const previous = uploadLock;
  let release: () => void = () => undefined;
  uploadLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    await writeFile(certTmp, certPem, { mode: 0o644, flag: "wx" });
    await writeFile(keyTmp, keyPem, { mode: 0o600, flag: "wx" });
    await rename(certTmp, certPath);
    await rename(keyTmp, keyPath);
  } catch (error) {
    await rm(certTmp, { force: true });
    await rm(keyTmp, { force: true });
    throw new FileRejectedError(
      `Could not write the certificate to ${config.TLS_CERT_DIR}: ${(error as Error).message}`,
      "UPLOAD_FAILED",
    );
  } finally {
    release();
  }

  await writeAudit({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: AUDIT_ACTION,
    entityType: "SystemSetting",
    entityId: "tls.certificate",
    metadata: { alias },
  });

  return getCurrentCertificate();
}
