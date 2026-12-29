/**
 * Prepares a load test: N participants with a known password, all enrolled in
 * the course given as COURSE_ID. Usage: COURSE_ID=<id> VIEWERS=20 tsx scripts/load/setup.ts
 */
import { prisma } from "@/server/db";
import { hashPassword } from "@/modules/auth/local/password";
import { enroll } from "@/modules/enrollment";
import { loadAuthorizedUser } from "@/modules/authorization";

(async () => {
  const courseId = process.env.COURSE_ID;
  const n = Number(process.env.VIEWERS ?? 20);
  if (!courseId) throw new Error("COURSE_ID is required");
  const hash = await hashPassword("Load-Test-Password-1");
  const role = await prisma.role.findUniqueOrThrow({
    where: { key: "PARTICIPANT" },
  });
  for (let i = 1; i <= n; i++) {
    const email = `load-${i}@loadtest.local`;
    const user = await prisma.user.upsert({
      where: { email },
      create: {
        email,
        displayName: `Load ${i}`,
        firstName: "Load",
        lastName: String(i),
        authProvider: "LOCAL",
        passwordHash: hash,
      },
      update: {
        passwordHash: hash,
        status: "ACTIVE",
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: role.id } },
      create: { userId: user.id, roleId: role.id },
      update: {},
    });
    await prisma.privacyConsent.createMany({
      data: [{ userId: user.id, version: 1 }],
      skipDuplicates: true,
    });
    await enroll(await loadAuthorizedUser(user.id), courseId);
  }
  console.log(`ready: ${n} viewers enrolled`);
  await prisma.$disconnect();
})();
