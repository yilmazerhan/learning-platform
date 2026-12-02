/** The privacy (aydınlatma) notice and each person's acknowledgement of its current version. */
import { prisma } from "@/server/db";
import { writeAudit } from "@/modules/audit";
import { assert, type AuthorizedUser } from "@/modules/authorization";
import { ConflictError } from "@/server/http/handler";

const VERSION_KEY = "privacy.noticeVersion";
const TEXT_KEY = "privacy.noticeText";

export interface NoticeDto {
  version: number;
  text: string;
  accepted: boolean;
}

async function current() {
  const [v, t] = await Promise.all([
    prisma.systemSetting.findUnique({ where: { key: VERSION_KEY } }),
    prisma.systemSetting.findUnique({ where: { key: TEXT_KEY } }),
  ]);
  const version = Number(v?.value);
  return {
    version: Number.isInteger(version) && version >= 1 ? version : 1,
    text: t?.value ?? "",
  };
}

export async function getNotice(userId: string): Promise<NoticeDto> {
  const { version, text } = await current();
  const accepted =
    (await prisma.privacyConsent.count({ where: { userId, version } })) > 0;
  return { version, text, accepted };
}

/** Records the acknowledgement of the *current* version (idempotent). */
export async function acceptNotice(
  userId: string,
  version: number,
): Promise<NoticeDto> {
  const now = await current();
  if (version !== now.version)
    throw new ConflictError("Aydınlatma metni güncellendi; yeniden okuyun.");
  await prisma.$transaction(async (tx) => {
    const made = await tx.privacyConsent.createMany({
      data: [{ userId, version }],
      skipDuplicates: true,
    });
    if (made.count > 0) {
      await writeAudit(
        {
          actorId: userId,
          action: "PRIVACY_NOTICE_ACCEPTED",
          entityType: "User",
          entityId: userId,
          metadata: { version },
        },
        tx,
      );
    }
  });
  return getNotice(userId);
}

/** Admin: change the text. `newVersion` asks everyone to acknowledge it again. */
export async function updateNotice(
  authz: AuthorizedUser,
  input: { text: string; newVersion: boolean },
) {
  assert(authz, "SETTINGS_EDIT");
  const { version } = await current();
  const next = input.newVersion ? version + 1 : version;
  await prisma.$transaction(async (tx) => {
    await tx.systemSetting.upsert({
      where: { key: TEXT_KEY },
      create: {
        key: TEXT_KEY,
        type: "STRING",
        category: "privacy",
        value: input.text,
        updatedById: authz.id,
      },
      update: { value: input.text, updatedById: authz.id },
    });
    await tx.systemSetting.upsert({
      where: { key: VERSION_KEY },
      create: {
        key: VERSION_KEY,
        type: "INT",
        category: "privacy",
        value: String(next),
        updatedById: authz.id,
      },
      update: { value: String(next), updatedById: authz.id },
    });
    await writeAudit(
      {
        actorId: authz.id,
        action: "PRIVACY_NOTICE_UPDATED",
        entityType: "SystemSetting",
        entityId: TEXT_KEY,
        metadata: { version: next },
      },
      tx,
    );
  });
  return { version: next, text: input.text };
}
