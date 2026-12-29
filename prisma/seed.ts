/**
 * `npm run db:seed` — development only. Refuses to run when
 * NODE_ENV=production. Idempotent: safe to run repeatedly.
 *
 * Creates the baseline system data (via bootstrapSystemData), four
 * departments, a group and three demo users (participant, instructor,
 * admin).
 */
import { randomBytes } from "node:crypto";
import { config } from "@/server/config";
import { prisma } from "@/server/db";
import { hashPassword } from "@/modules/auth/local";
import { bootstrapSystemData } from "./lib/bootstrap-system-data";

const DEPARTMENTS = [
  { key: "marketing", name: "Pazarlama" },
  { key: "product", name: "Ürün" },
  { key: "engineering", name: "Mühendislik" },
  { key: "sales", name: "Satış" },
];

async function upsertDepartment(dept: { key: string; name: string }) {
  return prisma.department.upsert({
    where: { key: dept.key },
    create: { key: dept.key, name: dept.name },
    update: { name: dept.name },
  });
}

async function upsertLocalUser(input: {
  email: string;
  displayName: string;
  firstName: string;
  lastName: string;
  departmentId?: string;
  passwordHash: string;
  roleKey: string;
}) {
  const user = await prisma.user.upsert({
    where: { email: input.email },
    create: {
      email: input.email,
      displayName: input.displayName,
      firstName: input.firstName,
      lastName: input.lastName,
      departmentId: input.departmentId,
      authProvider: "LOCAL",
      passwordHash: input.passwordHash,
      passwordUpdatedAt: new Date(),
      status: "ACTIVE",
    },
    update: {
      displayName: input.displayName,
      departmentId: input.departmentId,
      // Reset on every run: these are throwaway dev accounts, and a fixed,
      // freshly-printed password is more useful than a stale one from a
      // previous run (or from db:bootstrap creating the same email first).
      passwordHash: input.passwordHash,
      passwordUpdatedAt: new Date(),
    },
  });

  const role = await prisma.role.findUniqueOrThrow({
    where: { key: input.roleKey },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: user.id, roleId: role.id } },
    create: { userId: user.id, roleId: role.id },
    update: {},
  });

  return user;
}

async function main() {
  if (config.NODE_ENV === "production") {
    console.error(
      "db:seed is a development-only command and refuses to run when NODE_ENV=production.",
    );
    process.exitCode = 1;
    return;
  }

  await bootstrapSystemData(prisma);

  const departments = new Map<
    string,
    Awaited<ReturnType<typeof upsertDepartment>>
  >();
  for (const dept of DEPARTMENTS) {
    departments.set(dept.key, await upsertDepartment(dept));
  }
  const marketing = departments.get("marketing");
  if (!marketing) {
    throw new Error(
      "Marketing department was not seeded — this should be unreachable.",
    );
  }

  const devPassword = `Dev-${randomBytes(9).toString("base64url")}!1`;
  const passwordHash = await hashPassword(devPassword);

  await upsertLocalUser({
    email: "john.doe@example.local",
    displayName: "John Doe",
    firstName: "John",
    lastName: "Doe",
    departmentId: marketing.id,
    passwordHash,
    roleKey: "PARTICIPANT",
  });

  const jane = await upsertLocalUser({
    email: "jane.manager@example.local",
    displayName: "Jane Manager",
    firstName: "Jane",
    lastName: "Manager",
    departmentId: marketing.id,
    passwordHash,
    roleKey: "INSTRUCTOR",
  });

  await upsertLocalUser({
    email: "admin@example.local",
    displayName: "Admin",
    firstName: "Admin",
    lastName: "User",
    passwordHash,
    roleKey: "ADMIN",
  });

  await prisma.department.update({
    where: { id: marketing.id },
    data: { managerId: jane.id },
  });

  const instructors = await prisma.group.upsert({
    where: { key: "instructors" },
    create: { key: "instructors", name: "Eğitmenler" },
    update: {},
  });
  await prisma.userGroup.upsert({
    where: { userId_groupId: { userId: jane.id, groupId: instructors.id } },
    create: { userId: jane.id, groupId: instructors.id },
    update: {},
  });

  console.log(
    "\nSeed complete. Demo accounts (development only, never use in production):",
  );
  console.log(
    `  john.doe@example.local    PARTICIPANT  password: ${devPassword}`,
  );
  console.log(
    `  jane.manager@example.local INSTRUCTOR  password: ${devPassword}`,
  );
  console.log(
    `  admin@example.local        ADMIN     password: ${devPassword}`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
