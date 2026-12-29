import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { updateJobSchedule } from "@/modules/administration";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { cleanup, person } from "../support/courses";

let admin: Awaited<ReturnType<typeof person>>;
let key = "";
let original: { cronExpression: string; timezone: string; isEnabled: boolean };

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  admin = await person("ADMIN");
  const row = await prisma.jobSchedule.findFirstOrThrow({
    orderBy: { key: "asc" },
  });
  key = row.key;
  original = {
    cronExpression: row.cronExpression,
    timezone: row.timezone,
    isEnabled: row.isEnabled,
  };
});
afterAll(async () => {
  await prisma.jobSchedule.update({ where: { key }, data: original });
  await cleanup();
  await prisma.$disconnect();
});

describe("editing a job schedule", () => {
  it("changes the cron expression, shows the new next run at once, and audits before and after", async () => {
    const updated = await updateJobSchedule(
      key,
      { cronExpression: "15 4 * * *", timezone: "Europe/Istanbul" },
      admin.user.id,
    );
    expect(updated.cronExpression).toBe("15 4 * * *");
    expect(updated.timezone).toBe("Europe/Istanbul");
    // 04:15 Istanbul is 01:15 UTC (no daylight saving in Turkey).
    expect(updated.nextRunAt?.getUTCHours()).toBe(1);
    expect(updated.nextRunAt?.getUTCMinutes()).toBe(15);
    expect(updated.nextRunAt && updated.nextRunAt > new Date()).toBe(true);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "JOB_SCHEDULE_UPDATED", entityId: key },
      orderBy: { createdAt: "desc" },
    });
    expect(audit.metadata).toMatchObject({
      before: { cronExpression: original.cronExpression },
      after: { cronExpression: "15 4 * * *", timezone: "Europe/Istanbul" },
    });
  });

  it("is still there after the system data is installed again (an upgrade must not reset it)", async () => {
    await updateJobSchedule(
      key,
      { cronExpression: "5 5 * * 1" },
      admin.user.id,
    );
    await bootstrapSystemData(prisma);
    const row = await prisma.jobSchedule.findUniqueOrThrow({ where: { key } });
    expect(row.cronExpression).toBe("5 5 * * 1");
  });

  it("refuses an expression that cannot be parsed", async () => {
    const { jobScheduleUpdateSchema } =
      await import("@/modules/administration");
    expect(
      jobScheduleUpdateSchema.safeParse({ cronExpression: "not a cron" })
        .success,
    ).toBe(false);
    expect(
      jobScheduleUpdateSchema.safeParse({ cronExpression: "0 3 * * *" })
        .success,
    ).toBe(true);
  });
});
