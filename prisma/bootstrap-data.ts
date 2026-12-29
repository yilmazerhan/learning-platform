/**
 * `npm run db:bootstrap-data` — idempotent upsert of permissions, roles,
 * email templates, job schedules and baseline settings only (no admin
 * account, no prompts). Used by the test run's `pretest` and safe anywhere.
 */
import { prisma } from "@/server/db";
import { bootstrapSystemData } from "./lib/bootstrap-system-data";

bootstrapSystemData(prisma)
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
