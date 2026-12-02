/**
 * SMTP settings stored in the database (single row), edited from
 * Administration -> Settings -> E-posta. The password is AES-256-GCM
 * encrypted and never returned: the API only says whether one is set.
 * Certificate verification stays an environment-only switch
 * (`SMTP_TLS_REJECT_UNAUTHORIZED`, see CONFIGURATION.md) and is
 * deliberately not exposed here.
 */
import nodemailer, { type Transporter } from "nodemailer";
import { z } from "zod";
import type { SmtpSecurity } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { decryptSecret, encryptSecret } from "@/server/secrets";
import { writeAudit } from "@/modules/audit";

export const smtpSettingsSchema = z
  .object({
    enabled: z.boolean(),
    host: z.string().trim().max(255),
    port: z.number().int().min(1).max(65535),
    security: z.enum(["NONE", "STARTTLS", "TLS"]),
    username: z.string().trim().max(255).nullable(),
    /** Omit to keep the stored password; send a value to replace it. */
    password: z.string().min(1).max(1024).optional(),
    clearPassword: z.boolean().optional(),
    fromAddress: z.string().trim().max(255),
    replyTo: z.string().trim().email().max(255).nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.enabled && !v.host) {
      ctx.addIssue({
        code: "custom",
        path: ["host"],
        message: "E-posta gönderimi açıkken sunucu adresi zorunludur.",
      });
    }
    if (v.enabled && !v.fromAddress) {
      ctx.addIssue({
        code: "custom",
        path: ["fromAddress"],
        message: "E-posta gönderimi açıkken gönderen adresi zorunludur.",
      });
    }
  });
export type SmtpSettingsInput = z.infer<typeof smtpSettingsSchema>;

export const smtpTestSchema = z
  .object({
    to: z.string().trim().email(),
    /** When present, the form's unsaved values are tested instead of the stored ones. */
    settings: smtpSettingsSchema.optional(),
  })
  .strict();
export type SmtpTestInput = z.infer<typeof smtpTestSchema>;

export interface SmtpSettingsDto {
  enabled: boolean;
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string | null;
  hasPassword: boolean;
  fromAddress: string;
  replyTo: string | null;
}

export interface SmtpConnection {
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string | null;
  password: string | null;
  fromAddress: string;
  replyTo: string | null;
}

async function loadRow() {
  return prisma.smtpSettings.upsert({
    where: { id: 1 },
    create: { id: 1 },
    update: {},
  });
}

export async function getSmtpSettings(): Promise<SmtpSettingsDto> {
  const row = await loadRow();
  return {
    enabled: row.enabled,
    host: row.host,
    port: row.port,
    security: row.security,
    username: row.username,
    hasPassword: row.passwordEnc !== null,
    fromAddress: row.fromAddress,
    replyTo: row.replyTo,
  };
}

export async function isEmailEnabled(): Promise<boolean> {
  const row = await loadRow();
  return row.enabled && row.host !== "" && row.fromAddress !== "";
}

export async function loadSmtpConnection(): Promise<SmtpConnection> {
  const row = await loadRow();
  return {
    host: row.host,
    port: row.port,
    security: row.security,
    username: row.username,
    password: row.passwordEnc ? decryptSecret(row.passwordEnc) : null,
    fromAddress: row.fromAddress,
    replyTo: row.replyTo,
  };
}

export async function updateSmtpSettings(
  input: SmtpSettingsInput,
  actorId: string,
): Promise<SmtpSettingsDto> {
  const before = await getSmtpSettings();
  const passwordEnc =
    input.password !== undefined
      ? encryptSecret(input.password)
      : input.clearPassword
        ? null
        : undefined;

  await prisma.$transaction(async (tx) => {
    await tx.smtpSettings.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        enabled: input.enabled,
        host: input.host,
        port: input.port,
        security: input.security,
        username: input.username,
        passwordEnc: passwordEnc ?? null,
        fromAddress: input.fromAddress,
        replyTo: input.replyTo,
        updatedById: actorId,
      },
      update: {
        enabled: input.enabled,
        host: input.host,
        port: input.port,
        security: input.security,
        username: input.username,
        ...(passwordEnc !== undefined ? { passwordEnc } : {}),
        fromAddress: input.fromAddress,
        replyTo: input.replyTo,
        updatedById: actorId,
      },
    });
    await writeAudit(
      {
        actorId,
        action: "SMTP_SETTINGS_UPDATED",
        entityType: "SmtpSettings",
        entityId: "1",
        // Never the password itself — only whether it changed.
        metadata: {
          before,
          after: {
            enabled: input.enabled,
            host: input.host,
            port: input.port,
            security: input.security,
            username: input.username,
            fromAddress: input.fromAddress,
            replyTo: input.replyTo,
          },
          passwordChanged: passwordEnc !== undefined,
        },
      },
      tx,
    );
  });
  return getSmtpSettings();
}

export function buildTransport(conn: SmtpConnection): Transporter {
  return nodemailer.createTransport({
    host: conn.host,
    port: conn.port,
    secure: conn.security === "TLS",
    requireTLS: conn.security === "STARTTLS",
    ignoreTLS: conn.security === "NONE",
    tls: { rejectUnauthorized: config.SMTP_TLS_REJECT_UNAUTHORIZED },
    connectionTimeout: config.SMTP_TIMEOUT_MS,
    socketTimeout: config.SMTP_TIMEOUT_MS,
    greetingTimeout: config.SMTP_TIMEOUT_MS,
    auth: conn.username
      ? { user: conn.username, pass: conn.password ?? "" }
      : undefined,
  });
}

/** Turns a transport error into something an administrator can act on. */
export function explainSmtpError(error: unknown): string {
  const err = error as {
    code?: string;
    responseCode?: number;
    message?: string;
  };
  switch (err.code) {
    case "ECONNREFUSED":
      return "Sunucuya bağlanılamadı: bağlantı reddedildi. Adresi ve portu kontrol edin.";
    case "ETIMEDOUT":
    case "ESOCKET":
    case "ECONNECTION":
      return "Sunucuya bağlanılamadı: zaman aşımı. Adres, port ve güvenlik duvarını kontrol edin.";
    case "ENOTFOUND":
    case "EDNS":
      return "Sunucu adresi çözümlenemedi. Adı kontrol edin.";
    case "EAUTH":
      return "Kimlik doğrulama başarısız. Kullanıcı adı ve parolayı kontrol edin.";
    case "ETLS":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
      return "Sunucunun TLS sertifikası doğrulanamadı. Sertifikanın geçerli ve güvenilir olduğundan emin olun.";
    case "EENVELOPE":
      return "Gönderen veya alıcı adresi sunucu tarafından reddedildi.";
    default:
      return `E-posta gönderilemedi: ${err.message ?? "bilinmeyen hata"}`;
  }
}

export interface SmtpTestTarget {
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string | null;
  /** True when the stored (not typed) password was used for this test. */
  storedPasswordUsed: boolean;
}

export class SmtpTestError extends Error {
  constructor(
    message: string,
    public readonly target?: SmtpTestTarget,
  ) {
    super(message);
  }
}

/**
 * The form points the test at a different server/account than the saved one
 * and no password was typed: the stored password is never sent anywhere but
 * the target it was saved for.
 */
export class SmtpPasswordRequiredError extends Error {}

function sameSmtpTarget(
  a: SmtpSettingsInput | SmtpConnection,
  b: SmtpConnection,
): boolean {
  return (
    a.host.trim().toLowerCase() === b.host.trim().toLowerCase() &&
    a.port === b.port &&
    a.security === b.security &&
    (a.username ?? "") === (b.username ?? "")
  );
}

/**
 * Sends one message synchronously and reports the outcome. Uses the form's
 * unsaved values when given, so an administrator can test before saving. The
 * stored password fills in a blank password field only while host, port,
 * security and username still equal the stored ones; otherwise it must be
 * typed again (SmtpPasswordRequiredError).
 */
export async function sendSmtpTest(
  input: SmtpTestInput,
  appName: string,
): Promise<SmtpTestTarget> {
  const stored = await loadSmtpConnection();
  let storedPasswordUsed = false;
  let conn: SmtpConnection = stored;
  if (input.settings) {
    const form = input.settings;
    let password = form.password ?? null;
    if (form.password === undefined && !form.clearPassword) {
      if (sameSmtpTarget(form, stored)) {
        password = stored.password;
        storedPasswordUsed = password !== null;
      } else if (stored.password !== null && form.username) {
        throw new SmtpPasswordRequiredError(
          "Sunucu, port, güvenlik veya kullanıcı adı değiştirildi: kayıtlı parola başka bir sunucuya gönderilmez. Testi yapmak için parolayı yeniden girin.",
        );
      }
    }
    conn = {
      host: form.host,
      port: form.port,
      security: form.security,
      username: form.username,
      password,
      fromAddress: form.fromAddress,
      replyTo: form.replyTo,
    };
  } else {
    storedPasswordUsed = stored.password !== null && stored.username !== null;
  }

  const target: SmtpTestTarget = {
    host: conn.host,
    port: conn.port,
    security: conn.security,
    username: conn.username,
    storedPasswordUsed,
  };

  if (!conn.host || !conn.fromAddress) {
    throw new SmtpTestError(
      "Test için sunucu adresi ve gönderen adresi gerekli.",
      target,
    );
  }
  const transport = buildTransport(conn);
  try {
    await transport.sendMail({
      from: conn.fromAddress,
      replyTo: conn.replyTo ?? undefined,
      to: input.to,
      subject: `${appName} test e-postası`,
      html: `<p>Bu e-posta, ${appName} e-posta ayarlarının çalıştığını doğrulamak için gönderildi.</p>`,
    });
  } catch (error) {
    throw new SmtpTestError(explainSmtpError(error), target);
  } finally {
    transport.close();
  }
  return target;
}
