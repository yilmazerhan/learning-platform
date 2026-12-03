/**
 * `OLD_SECRETS_KEY=... NEW_SECRETS_KEY=... npm run secrets:rotate`
 * Re-encrypts the database secrets. Afterwards set SECRETS_KEY to the new
 * value and restart the application and worker.
 */
import { prisma } from "@/server/db";
import { rotateSecretsKey } from "@/modules/privacy/rotate-key";

(async () => {
  const oldKey = process.env.OLD_SECRETS_KEY;
  const newKey = process.env.NEW_SECRETS_KEY;
  if (!oldKey || !newKey) {
    console.error("Set OLD_SECRETS_KEY and NEW_SECRETS_KEY.");
    process.exitCode = 1;
    return;
  }
  try {
    const { rotated } = await rotateSecretsKey(oldKey, newKey);
    console.log(
      `Re-encrypted ${rotated} secret(s). Now set SECRETS_KEY to the new value and restart.`,
    );
  } catch (err) {
    console.error(
      `Rotation failed, nothing changed: ${(err as Error).message}`,
    );
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
})();
