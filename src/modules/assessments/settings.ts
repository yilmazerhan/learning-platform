import { prisma } from "@/server/db";
import { writeAudit } from "@/modules/audit";
import { assert, type AuthorizedUser } from "@/modules/authorization";

const KEY = "quiz.defaultMaxAttempts";
const FALLBACK = 3;

/** How many attempts a quiz allows per cycle unless it sets its own number. */
export async function getDefaultMaxAttempts(): Promise<number> {
  const row = await prisma.systemSetting.findUnique({ where: { key: KEY } });
  const n = Number(row?.value);
  return Number.isInteger(n) && n >= 1 ? n : FALLBACK;
}

export async function getQuizSettings(authz: AuthorizedUser) {
  assert(authz, "SETTINGS_VIEW");
  return { maxAttempts: await getDefaultMaxAttempts() };
}

export async function updateQuizSettings(
  authz: AuthorizedUser,
  input: { maxAttempts: number },
) {
  assert(authz, "SETTINGS_EDIT");
  await prisma.$transaction(async (tx) => {
    await tx.systemSetting.upsert({
      where: { key: KEY },
      create: {
        key: KEY,
        type: "INT",
        category: "quiz",
        description: "Default number of attempts per quiz cycle.",
        value: String(input.maxAttempts),
        updatedById: authz.id,
      },
      update: { value: String(input.maxAttempts), updatedById: authz.id },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "QUIZ_DEFAULT_ATTEMPTS_CHANGED",
        entityType: "SystemSetting",
        entityId: KEY,
        metadata: { maxAttempts: input.maxAttempts },
      },
      tx,
    );
  });
  return { maxAttempts: input.maxAttempts };
}
