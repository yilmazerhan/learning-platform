/**
 * AES-256-GCM for secrets that must live in the database (SMTP password,
 * LDAP service-account password, ...). The key is derived from
 * `SECRETS_KEY` (or `SECRETS_KEY_FILE`); outside production it falls back
 * to `SESSION_SECRET` so a fresh checkout works. Ciphertext format:
 * `v1:<iv>:<tag>:<data>`, all base64url. A secret is never returned by any
 * API; callers only ever learn whether one is set.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { config } from "@/server/config";

const VERSION = "v1";

function deriveKey(material: string): Buffer {
  return createHash("sha256").update(material).digest();
}

function key(): Buffer {
  const material =
    config.SECRETS_KEY ??
    (config.NODE_ENV === "production" ? undefined : config.SESSION_SECRET);
  if (!material) throw new Error("SECRETS_KEY is not configured.");
  return deriveKey(material);
}

export function encryptSecret(plain: string, keyMaterial?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    keyMaterial ? deriveKey(keyMaterial) : key(),
    iv,
  );
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv, tag, data]
    .map((p, i) => (i === 0 ? p : (p as Buffer).toString("base64url")))
    .join(":");
}

export function decryptSecret(encrypted: string, keyMaterial?: string): string {
  const [version, iv, tag, data] = encrypted.split(":");
  if (version !== VERSION || !iv || !tag || !data) {
    throw new Error("Unsupported secret format.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    keyMaterial ? deriveKey(keyMaterial) : key(),
    Buffer.from(iv, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

/** Re-encrypts a stored secret from one key to another (key rotation). */
export function reencryptSecret(
  encrypted: string,
  oldMaterial: string,
  newMaterial: string,
): string {
  return encryptSecret(decryptSecret(encrypted, oldMaterial), newMaterial);
}
