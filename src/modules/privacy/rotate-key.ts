/**
 * Moves every encrypted database secret (SMTP and directory passwords) from
 * one `SECRETS_KEY` to another, all or nothing. See DEPLOYMENT.md for the
 * procedure around it.
 */
import { prisma } from "@/server/db";
import { writeAudit } from "@/modules/audit";
import { decryptSecret, reencryptSecret } from "@/server/secrets";

export async function rotateSecretsKey(
  oldKey: string,
  newKey: string,
): Promise<{ rotated: number }> {
  if (oldKey === newKey)
    throw new Error("The new key is the same as the old one.");
  if (newKey.length < 32)
    throw new Error("The new key must be at least 32 characters.");
  let rotated = 0;
  await prisma.$transaction(async (tx) => {
    const smtp = await tx.smtpSettings.findUnique({ where: { id: 1 } });
    if (smtp?.passwordEnc) {
      const fresh = reencryptSecret(smtp.passwordEnc, oldKey, newKey);
      if (
        decryptSecret(fresh, newKey) !== decryptSecret(smtp.passwordEnc, oldKey)
      )
        throw new Error("Verification failed for the SMTP password.");
      await tx.smtpSettings.update({
        where: { id: 1 },
        data: { passwordEnc: fresh },
      });
      rotated += 1;
    }
    const dir = await tx.directoryConnection.findUnique({ where: { id: 1 } });
    if (dir?.bindPasswordEnc) {
      const fresh = reencryptSecret(dir.bindPasswordEnc, oldKey, newKey);
      if (
        decryptSecret(fresh, newKey) !==
        decryptSecret(dir.bindPasswordEnc, oldKey)
      )
        throw new Error("Verification failed for the directory password.");
      await tx.directoryConnection.update({
        where: { id: 1 },
        data: { bindPasswordEnc: fresh },
      });
      rotated += 1;
    }
    await writeAudit(
      {
        actorId: null,
        action: "SECRETS_KEY_ROTATED",
        entityType: "System",
        entityId: "secrets",
        metadata: { secrets: rotated },
      },
      tx,
    );
  });
  return { rotated };
}
