import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import {
  listEmailTemplates,
  updateEmailTemplate,
  previewEmailTemplate,
  listEmailLogs,
  listJobs,
  getJob,
  retryJob,
  cancelJob,
  listJobSchedules,
  listAuditLogs,
  listAuditLogsForExport,
  listSystemSettings,
  updateSystemSetting,
} from "@/modules/administration";
import { WorkflowError } from "@/server/http/handler";
import { writeAudit } from "@/modules/audit";

/**
 * Administration — email templates and logs, background jobs, audit logs,
 * system settings.
 */

const createdUserIds: string[] = [];
const createdJobIds: bigint[] = [];
const createdDepartmentIds: string[] = [];

afterAll(async () => {
  if (createdJobIds.length) {
    await prisma.backgroundJob.deleteMany({
      where: { id: { in: createdJobIds } },
    });
  }
  if (createdUserIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  if (createdDepartmentIds.length) {
    await prisma.department.deleteMany({
      where: { id: { in: createdDepartmentIds } },
    });
  }
  await prisma.$disconnect();
});

async function createActor(displayName: string) {
  const user = await prisma.user.create({
    data: {
      email: `admin2-actor-${randomUUID()}@editortest.local`,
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

describe("Email administration", () => {
  it("lists+updates the seeded templates, and previews without sending", async () => {
    const templates = await listEmailTemplates();
    const passwordReset = templates.find((t) => t.key === "password_reset");
    expect(passwordReset).toBeDefined();
    if (!passwordReset)
      throw new Error("expected the seeded password_reset template to exist");

    const actor = await createActor("Admin Actor Email");
    const updated = await updateEmailTemplate(
      "password_reset",
      { name: passwordReset.name },
      actor.id,
    );
    expect(updated.updatedById).toBe(actor.id);

    const preview = await previewEmailTemplate("password_reset", {
      resetUrl: "https://example.test/reset",
      ttlMinutes: 60,
    });
    expect(preview.body).toContain("https://example.test/reset");
  });

  it("returns log rows with a stringified id/jobId, so a route handler's JSON.stringify never throws on a BigInt", async () => {
    const job = await prisma.backgroundJob.create({
      data: { type: "EMAIL_SEND", payload: {} },
    });
    createdJobIds.push(job.id);
    await prisma.emailLog.create({
      data: {
        templateKey: "password_reset",
        toAddress: "bigint-regression@editortest.local",
        subject: "Test",
        jobId: job.id,
      },
    });
    const logs = await listEmailLogs(1, 1);
    expect(typeof logs.items[0].id).toBe("string");
    expect(typeof logs.items[0].jobId).toBe("string");
    expect(() => JSON.stringify(logs.items[0])).not.toThrow();
  });
});

describe("Background jobs", () => {
  it("lists, retries a dead job, and cancels a pending job", async () => {
    const actor = await createActor("Admin Actor Jobs");
    const deadJob = await prisma.backgroundJob.create({
      data: { type: "TEMP_FILE_CLEANUP", payload: {}, status: "DEAD" },
    });
    createdJobIds.push(deadJob.id);
    const pendingJob = await prisma.backgroundJob.create({
      data: { type: "TEMP_FILE_CLEANUP", payload: {}, status: "PENDING" },
    });
    createdJobIds.push(pendingJob.id);

    const list = await listJobs({ page: 1, pageSize: 50 });
    expect(list.items.some((j) => j.id === deadJob.id.toString())).toBe(true);

    const fetched = await getJob(deadJob.id);
    expect(fetched.id).toBe(deadJob.id.toString());

    const retried = await retryJob(deadJob.id, actor.id);
    expect(retried.status).toBe("PENDING");
    await expect(retryJob(deadJob.id, actor.id)).rejects.toBeInstanceOf(
      WorkflowError,
    );

    const cancelled = await cancelJob(pendingJob.id, actor.id);
    expect(cancelled.status).toBe("DEAD");
    await expect(cancelJob(pendingJob.id, actor.id)).rejects.toBeInstanceOf(
      WorkflowError,
    );
  });

  it("lists the seeded job schedules", async () => {
    const schedules = await listJobSchedules();
    expect(schedules.some((s) => s.key === "temp-file-cleanup")).toBe(true);
  });
});

describe("Audit logs", () => {
  async function probe(actorId: string, action = "TEST_AUDIT_PROBE") {
    const entityId = randomUUID();
    await writeAudit({ actorId, action, entityType: "Probe", entityId });
    return entityId;
  }

  it("lists entries filtered by action", async () => {
    const actor = await createActor("Admin Actor Audit");
    await probe(actor.id);

    const result = await listAuditLogs({
      action: "TEST_AUDIT_PROBE",
      page: 1,
      pageSize: 10,
    });
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.every((l) => l.action === "TEST_AUDIT_PROBE")).toBe(
      true,
    );
    expect(typeof result.items[0].id).toBe("string");
    expect(() => JSON.stringify(result.items[0])).not.toThrow();
  });

  it("filters by entityId and by a from/to date range", async () => {
    const actor = await createActor("Admin Actor Audit Range");
    const entityId = await probe(actor.id);

    const byEntityId = await listAuditLogs({ entityId, page: 1, pageSize: 10 });
    expect(byEntityId.items).toHaveLength(1);

    const future = new Date(Date.now() + 60_000);
    const outsideRange = await listAuditLogs({
      entityId,
      from: future,
      page: 1,
      pageSize: 10,
    });
    expect(outsideRange.items).toHaveLength(0);

    const past = new Date(Date.now() - 60_000);
    const insideRange = await listAuditLogs({
      entityId,
      from: past,
      to: future,
      page: 1,
      pageSize: 10,
    });
    expect(insideRange.items).toHaveLength(1);
  });

  it("listAuditLogsForExport returns matching rows unpaginated, ready for CSV", async () => {
    const actor = await createActor("Admin Actor Audit Export");
    const entityId = await probe(actor.id);

    const rows = await listAuditLogsForExport({ entityId });
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe("TEST_AUDIT_PROBE");
    expect(typeof rows[0].id).toBe("string");
  });
});

describe("System settings", () => {
  it("omits the value of a secret row and updates a non-secret one", async () => {
    const actor = await createActor("Admin Actor Settings");
    const key = `test.setting.${randomUUID().slice(0, 8)}`;
    await prisma.systemSetting.create({
      data: { key, value: "initial", type: "STRING", category: "test" },
    });
    const secretKey = `test.secret.${randomUUID().slice(0, 8)}`;
    await prisma.systemSetting.create({
      data: {
        key: secretKey,
        value: "shh",
        type: "STRING",
        category: "test",
        isSecret: true,
      },
    });

    try {
      const settings = await listSystemSettings();
      const secretRow = settings.find((s) => s.key === secretKey);
      expect(secretRow?.value).toBeNull();

      const updated = await updateSystemSetting(key, "changed", actor.id);
      expect(updated.value).toBe("changed");
    } finally {
      await prisma.systemSetting.deleteMany({
        where: { key: { in: [key, secretKey] } },
      });
    }
  });
});
