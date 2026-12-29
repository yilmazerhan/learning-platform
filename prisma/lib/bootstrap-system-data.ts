/**
 * System data every environment needs to be minimally usable — permissions,
 * the three system roles, email templates, job schedules and the baseline
 * system settings. Safe to run in production; every write is an upsert
 * keyed on a stable business key, so running it twice changes nothing on
 * the second run.
 *
 * Shared by `prisma/bootstrap.ts` (production-safe) and `prisma/seed.ts`
 * (development demo data, which calls this first).
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { config } from "@/server/config";
import { encryptSecret } from "@/server/secrets";
import {
  PERMISSIONS,
  type PermissionKey,
} from "@/modules/authorization/permissions";

export { PERMISSIONS };

/** The narrowest role: no administration screens. Content permissions join in the content phase. */
const PARTICIPANT_PERMISSIONS: PermissionKey[] = [];

const INSTRUCTOR_PERMISSIONS: PermissionKey[] = [
  ...PARTICIPANT_PERMISSIONS,
  "COURSE_VIEW",
  "COURSE_EDIT",
  "COURSE_DELETE",
  "REPORT_VIEW",
];

const ADMIN_PERMISSIONS: PermissionKey[] = PERMISSIONS.map((p) => p.key);

export const ROLES: Array<{
  key: string;
  name: string;
  permissions: PermissionKey[];
}> = [
  {
    key: "PARTICIPANT",
    name: "Katılımcı",
    permissions: PARTICIPANT_PERMISSIONS,
  },
  { key: "INSTRUCTOR", name: "Eğitmen", permissions: INSTRUCTOR_PERMISSIONS },
  { key: "ADMIN", name: "Yönetici", permissions: ADMIN_PERMISSIONS },
];

const EMAIL_TEMPLATES: Array<{
  key: string;
  name: string;
  subjectTemplate: string;
  bodyTemplate: string;
}> = [
  {
    key: "password_reset",
    name: "Parola sıfırlama",
    subjectTemplate: "{{appName}} parolanızı sıfırlayın",
    bodyTemplate:
      '<p>Parolanızı sıfırlamak için aşağıdaki bağlantıyı kullanın. Bağlantı {{ttlMinutes}} dakika geçerlidir ve bir kez kullanılabilir.</p><p><a href="{{resetUrl}}">Parolayı sıfırla</a></p><p>Bu isteği siz yapmadıysanız bir işlem yapmanıza gerek yok.</p>',
  },
  {
    key: "smtp_test",
    name: "E-posta ayarları testi",
    subjectTemplate: "{{appName}} test e-postası",
    bodyTemplate:
      "<p>Bu e-posta, {{appName}} e-posta ayarlarının çalıştığını doğrulamak için gönderildi.</p>",
  },
  {
    key: "assignment_created",
    name: "Eğitim atandı",
    subjectTemplate: "Size bir eğitim atandı: {{courseTitle}}",
    bodyTemplate:
      '<p>{{assignerName}} size <strong>{{courseTitle}}</strong> eğitimini atadı.</p><p>{{dueLine}}</p><p><a href="{{courseUrl}}">Eğitime git</a></p>',
  },
  {
    key: "assignment_due_soon",
    name: "Eğitim son tarihi yaklaşıyor",
    subjectTemplate: "Son tarih yaklaşıyor: {{courseTitle}}",
    bodyTemplate:
      '<p><strong>{{courseTitle}}</strong> eğitimini {{dueAt}} tarihine kadar tamamlamanız gerekiyor.</p><p><a href="{{courseUrl}}">Eğitime git</a></p>',
  },
  {
    key: "assignment_overdue",
    name: "Eğitim son tarihi geçti",
    subjectTemplate: "Son tarih geçti: {{courseTitle}}",
    bodyTemplate:
      '<p><strong>{{courseTitle}}</strong> eğitiminin son tarihi ({{dueAt}}) geçti.</p><p><a href="{{courseUrl}}">Eğitime git</a></p>',
  },
  {
    key: "assignment_cancelled",
    name: "Eğitim ataması iptal edildi",
    subjectTemplate: "Eğitim atamanız iptal edildi: {{courseTitle}}",
    bodyTemplate:
      "<p><strong>{{courseTitle}}</strong> eğitimi için size yapılan atama iptal edildi.</p>",
  },
];

const JOB_SCHEDULES: Array<{
  key: string;
  jobType: string;
  cronExpression: string;
  timezone: string;
}> = [
  {
    key: "assignment-reminders",
    jobType: "ASSIGNMENT_REMINDER",
    cronExpression: "15 * * * *",
    timezone: "UTC",
  },
  {
    key: "certificate-reconcile",
    jobType: "CERTIFICATE_RENDER",
    cronExpression: "45 * * * *",
    timezone: "UTC",
  },
  {
    key: "retention-cleanup",
    jobType: "RETENTION_CLEANUP",
    cronExpression: "0 3 * * *",
    timezone: "Europe/Istanbul",
  },
  {
    key: "temp-file-cleanup",
    jobType: "TEMP_FILE_CLEANUP",
    cronExpression: "0 * * * *",
    timezone: "UTC",
  },
  {
    key: "session-cleanup",
    jobType: "SESSION_CLEANUP",
    cronExpression: "30 * * * *",
    timezone: "UTC",
  },
];

/**
 * Baseline `SystemSetting` rows. `platform.name` is seeded from APP_NAME
 * only the first time; after that Administration owns it. The backup
 * marker is set by the external backup script; the heartbeat by the worker.
 */
const SYSTEM_SETTINGS: Array<{
  key: string;
  type: string;
  category: string;
  description: string;
  initialValue?: string;
}> = [
  {
    key: "platform.name",
    type: "STRING",
    category: "branding",
    description: "Platform name shown in the header, emails and certificates.",
    initialValue: config.APP_NAME,
  },
  {
    key: "privacy.noticeVersion",
    type: "INT",
    category: "privacy",
    description:
      "Version of the privacy notice; raising it asks everyone to acknowledge it again.",
    initialValue: "1",
  },
  {
    key: "privacy.noticeText",
    type: "STRING",
    category: "privacy",
    description: "The privacy (aydınlatma) notice shown at first sign-in.",
    initialValue:
      "Bu platformda ad, soyad, e-posta, departman, eğitim ilerlemeniz, sınav sonuçlarınız ve sertifikalarınız işlenir. Veriler yalnızca eğitim yönetimi, raporlama ve yasal yükümlülükler için kullanılır, kurum dışına aktarılmaz. Hesabınız kapatıldıktan sonra kişisel verileriniz saklama süresi sonunda anonimleştirilir. Verilerinizin bir kopyasını hesap sayfanızdan indirebilirsiniz. Başvurularınız için kurumunuzun veri sorumlusuna ulaşabilirsiniz.",
  },
  {
    key: "quiz.defaultMaxAttempts",
    type: "INT",
    category: "quiz",
    description: "Default number of attempts per quiz cycle.",
    initialValue: "3",
  },
  {
    key: "system.backup.lastRunAt",
    type: "STRING",
    category: "backup",
    description:
      "ISO-8601 timestamp of the last successful backup run, set by scripts/backup.sh.",
  },
  {
    key: "system.worker.lastHeartbeatAt",
    type: "STRING",
    category: "worker",
    description:
      "ISO-8601 timestamp of the worker process's last successful poll tick.",
  },
];

export async function bootstrapSystemData(prisma: PrismaClient) {
  for (const permission of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { key: permission.key },
      create: permission,
      update: {
        category: permission.category,
        action: permission.action,
        description: permission.description,
      },
    });
  }

  for (const role of ROLES) {
    const row = await prisma.role.upsert({
      where: { key: role.key },
      create: { key: role.key, name: role.name, isSystem: true },
      update: { name: role.name, isSystem: true },
    });

    const permissions = await prisma.permission.findMany({
      where: { key: { in: role.permissions } },
      select: { id: true },
    });
    for (const permission of permissions) {
      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: { roleId: row.id, permissionId: permission.id },
        },
        create: { roleId: row.id, permissionId: permission.id },
        update: {},
      });
    }
  }

  for (const template of EMAIL_TEMPLATES) {
    await prisma.emailTemplate.upsert({
      where: { key: template.key },
      create: { ...template, isHtml: true, locale: "tr" },
      update: {
        name: template.name,
        subjectTemplate: template.subjectTemplate,
        bodyTemplate: template.bodyTemplate,
      },
    });
  }

  for (const setting of SYSTEM_SETTINGS) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      create: {
        key: setting.key,
        type: setting.type as never,
        category: setting.category,
        description: setting.description,
        value: setting.initialValue ?? null,
      },
      update: { description: setting.description },
    });
  }

  for (const schedule of JOB_SCHEDULES) {
    await prisma.jobSchedule.upsert({
      where: { key: schedule.key },
      create: {
        key: schedule.key,
        jobType: schedule.jobType as never,
        cronExpression: schedule.cronExpression,
        timezone: schedule.timezone,
      },
      // First install only: after that the administrator owns the schedule (Administration -> Background jobs); an upgrade must not reset it.
      update: {},
    });
  }

  // First install only. All three switches start on; a method is actually
  // usable only when it is also configured (SAML environment, directory
  // connection), so a fresh install shows just the local form.
  for (const method of ["LOCAL", "LDAP", "SAML"] as const) {
    await prisma.authMethodSetting.upsert({
      where: { method },
      create: { method, enabled: true },
      update: {},
    });
  }

  // First install only: environment SMTP_* values seed the row; after
  // that Administration -> Ayarlar -> E-posta owns it.
  await prisma.smtpSettings.upsert({
    where: { id: 1 },
    create: {
      id: 1,
      enabled: config.EMAIL_ENABLED && config.SMTP_HOST !== "",
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      security:
        config.SMTP_TLS === "tls"
          ? "TLS"
          : config.SMTP_TLS === "none"
            ? "NONE"
            : "STARTTLS",
      username: config.SMTP_USERNAME ?? null,
      passwordEnc: config.SMTP_PASSWORD
        ? encryptSecret(config.SMTP_PASSWORD)
        : null,
      fromAddress: config.SMTP_FROM,
      replyTo: config.SMTP_REPLY_TO ?? null,
    },
    update: {},
  });
}
