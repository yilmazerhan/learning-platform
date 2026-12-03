import { prisma } from "@/server/db";
import { getNotice } from "@/modules/privacy";

/** API routes answer 403 CONSENT_REQUIRED until the current privacy notice is accepted; tests that call routes as a user accept it first. */
export async function acceptCurrentNotice(userId: string): Promise<void> {
  const { version } = await getNotice(userId);
  await prisma.privacyConsent.createMany({
    data: [{ userId, version }],
    skipDuplicates: true,
  });
}
