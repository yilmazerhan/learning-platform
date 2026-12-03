import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { runClaimedJob } from "@/jobs/queue";
import {
  getSmtpSettings,
  sendSmtpTest,
  sendTemplatedEmail,
  SmtpTestError,
  updateSmtpSettings,
} from "@/modules/email";
// Side-effect import: registers the EMAIL_SEND handler this test exercises
// directly, mirroring how src/jobs/worker.ts wires it up.
import "@/modules/email/jobs";

/**
 * Phase 17 — email delivery. `.env`'s EMAIL_ENABLED=false in this test
 * environment, so `sendTemplatedEmail` always takes its SUPPRESSED path —
 * exactly the behavior a staging environment relies on ("logs instead of
 * sending"). The delivery/retry path is proven separately below by
 * building a job the same shape `sendTemplatedEmail` would build and
 * running it directly: SMTP_HOST/PORT (.env) has nothing listening in
 * this sandbox, so the send genuinely fails — a real, not simulated,
 * connection failure exercises "SMTP failure retries and records
 * lastError" for real.
 */

const createdUserIds: string[] = [];

afterAll(async () => {
  if (createdUserIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await prisma.$disconnect();
});

async function createUser(displayName: string) {
  const user = await prisma.user.create({
    data: {
      email: `email-${randomUUID()}@editortest.local`,
      displayName,
      firstName: displayName,
      lastName: "Test",
      authProvider: "LOCAL",
      passwordHash: "argon2id$fake$hash$for$testing",
    },
  });
  createdUserIds.push(user.id);
  return user;
}

describe("sendTemplatedEmail", () => {
  beforeAll(async () => {
    await prisma.smtpSettings.updateMany({ data: { enabled: false } });
  });

  it("suppresses delivery when e-mail sending is switched off in the SMTP settings, still logging the rendered subject", async () => {
    const user = await createUser("Email Suppressed User");
    await sendTemplatedEmail({
      templateKey: "assignment_cancelled",
      to: user.email,
      variables: { courseTitle: "Bilgi Güvenliği" },
      userId: user.id,
    });

    const log = await prisma.emailLog.findFirstOrThrow({
      where: { toAddress: user.email, templateKey: "assignment_cancelled" },
    });
    expect(log.status).toBe("SUPPRESSED");
    expect(log.subject).toBe("Eğitim atamanız iptal edildi: Bilgi Güvenliği");
    expect(log.jobId).toBeNull();
  });

  it("is a no-op on a repeated call with the same idempotency key", async () => {
    const user = await createUser("Email Idempotent User");
    const idempotencyKey = `test-idem-${randomUUID()}`;
    await sendTemplatedEmail({
      templateKey: "assignment_overdue",
      to: user.email,
      variables: { courseTitle: "P", dueAt: "1 Ocak", courseUrl: "https://x" },
      userId: user.id,
      idempotencyKey,
    });
    await sendTemplatedEmail({
      templateKey: "assignment_overdue",
      to: user.email,
      variables: { courseTitle: "P", dueAt: "1 Ocak", courseUrl: "https://x" },
      userId: user.id,
      idempotencyKey,
    });

    const logs = await prisma.emailLog.findMany({ where: { idempotencyKey } });
    expect(logs).toHaveLength(1);
  });

  it("logs nothing and skips delivery for a template that doesn't exist", async () => {
    const user = await createUser("Email Missing Template User");
    const templateKey = `does-not-exist-${randomUUID()}`;
    await sendTemplatedEmail({
      templateKey,
      to: user.email,
      variables: {},
      userId: user.id,
    });

    const log = await prisma.emailLog.findFirst({ where: { templateKey } });
    expect(log).toBeNull();
  });
});

describe("SMTP settings", () => {
  it("never returns the password, only whether one is stored", async () => {
    const actor = await createUser("Smtp Admin");
    const before = await getSmtpSettings();
    const saved = await updateSmtpSettings(
      {
        enabled: false,
        host: "smtp.example.local",
        port: 2525,
        security: "STARTTLS",
        username: "mailer",
        password: "super-secret-pw",
        fromAddress: "no-reply@example.local",
        replyTo: null,
      },
      actor.id,
    );
    expect(saved.hasPassword).toBe(true);
    expect(JSON.stringify(saved)).not.toContain("super-secret-pw");

    const row = await prisma.smtpSettings.findUniqueOrThrow({
      where: { id: 1 },
    });
    expect(row.passwordEnc).toMatch(/^v1:/);
    expect(row.passwordEnc).not.toContain("super-secret-pw");

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "SMTP_SETTINGS_UPDATED", actorId: actor.id },
    });
    expect(JSON.stringify(audit.metadata)).not.toContain("super-secret-pw");

    // Omitting the password keeps it; clearPassword removes it.
    const kept = await updateSmtpSettings(
      {
        ...before,
        enabled: false,
        host: "smtp.example.local",
        port: 2525,
        security: "STARTTLS",
        username: "mailer",
        fromAddress: "no-reply@example.local",
        replyTo: null,
      },
      actor.id,
    );
    expect(kept.hasPassword).toBe(true);
    const cleared = await updateSmtpSettings(
      {
        enabled: false,
        host: "smtp.example.local",
        port: 2525,
        security: "STARTTLS",
        username: "mailer",
        clearPassword: true,
        fromAddress: "no-reply@example.local",
        replyTo: null,
      },
      actor.id,
    );
    expect(cleared.hasPassword).toBe(false);
  });
});

describe("EMAIL_SEND job handler", () => {
  it("marks the EmailLog FAILED and records lastError on a real SMTP connection failure, leaving the job retryable", async () => {
    const log = await prisma.emailLog.create({
      data: {
        templateKey: "assignment_cancelled",
        toAddress: "nobody@editortest.local",
        subject: "Test delivery failure",
        status: "QUEUED",
      },
    });
    const job = await prisma.backgroundJob.create({
      data: {
        type: "EMAIL_SEND",
        payload: {
          emailLogId: log.id.toString(),
          to: "nobody@editortest.local",
          subject: "Test delivery failure",
          html: "<p>Body.</p>",
        },
      },
    });

    // runClaimedJob catches the handler's error itself and records the
    // outcome on the job row — it never rejects to its own caller.
    await runClaimedJob(job);

    const updatedLog = await prisma.emailLog.findUniqueOrThrow({
      where: { id: log.id },
    });
    expect(updatedLog.status).toBe("FAILED");
    expect(updatedLog.lastError).toBeTruthy();

    const updatedJob = await prisma.backgroundJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    expect(updatedJob.status).toBe("PENDING");
    expect(updatedJob.lastError).toBeTruthy();
    expect(updatedJob.scheduledAt.getTime()).toBeGreaterThan(Date.now());
  });
});

describe("SMTP test send", () => {
  const base = {
    enabled: true,
    port: 1, // nothing listens here
    security: "NONE" as const,
    username: null,
    fromAddress: "no-reply@example.local",
    replyTo: null,
  };

  it("explains a refused connection in plain Turkish, using the unsaved form values", async () => {
    await expect(
      sendSmtpTest(
        { to: "a@example.local", settings: { ...base, host: "127.0.0.1" } },
        "Test",
      ),
    ).rejects.toThrow(/bağlanılamadı/);
  });

  it("explains an unresolvable host", async () => {
    await expect(
      sendSmtpTest(
        {
          to: "a@example.local",
          settings: { ...base, port: 25, host: "no-such-host.invalid" },
        },
        "Test",
      ),
    ).rejects.toThrow(/çözümlenemedi|bağlanılamadı/);
  });

  it("refuses to test without a host", async () => {
    await expect(
      sendSmtpTest(
        { to: "a@example.local", settings: { ...base, host: "" } },
        "Test",
      ),
    ).rejects.toBeInstanceOf(SmtpTestError);
  });
});
