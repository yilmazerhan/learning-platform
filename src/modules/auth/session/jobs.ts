import { cleanupCaptchas } from "@/modules/auth/captcha";
import { registerJobHandler } from "@/jobs/queue";
import { prisma } from "@/server/db";
import { createLogger } from "@/server/logger";

const KEEP_EXPIRED_DAYS = 1;
const KEEP_REVOKED_DAYS = 30;

/**
 * Removes sessions that can never be used again: expired ones (a day of
 * grace for support questions) and revoked ones (kept 30 days so the sign-in
 * history of an account still shows). Live sessions are never touched.
 */
export async function cleanupSessions(now = new Date()): Promise<number> {
  const day = 24 * 60 * 60_000;
  const { count } = await prisma.session.deleteMany({
    where: {
      OR: [
        {
          expiresAt: { lt: new Date(now.getTime() - KEEP_EXPIRED_DAYS * day) },
        },
        {
          revokedAt: { lt: new Date(now.getTime() - KEEP_REVOKED_DAYS * day) },
        },
      ],
    },
  });
  return count;
}

registerJobHandler("SESSION_CLEANUP", async () => {
  createLogger("worker").info(
    {
      removed: await cleanupSessions(),
      captchasRemoved: await cleanupCaptchas(),
    },
    "session cleanup finished",
  );
});
