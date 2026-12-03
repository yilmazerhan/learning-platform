// @vitest-environment node
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { getSystemMetrics } from "@/modules/administration";
import { hashPassword } from "@/modules/auth/local";
import { createSession, SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { GET } from "@/app/api/v1/admin/system/route";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { acceptCurrentNotice } from "../support/consent";

const userIds: string[] = [];

async function sessionOf(roleKey: string): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `sys-${roleKey.toLowerCase()}-${randomUUID()}@sys.local`,
      displayName: `Sys ${roleKey}`,
      firstName: "Sys",
      lastName: roleKey,
      authProvider: "LOCAL",
      passwordHash: await hashPassword("Correct-Horse-9"),
      status: "ACTIVE",
    },
  });
  userIds.push(user.id);
  const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  await acceptCurrentNotice(user.id);
  return (await createSession({ userId: user.id, authProvider: "LOCAL" }))
    .cookieValue;
}

const call = (cookie?: string) =>
  GET(
    new NextRequest("http://localhost:3000/api/v1/admin/system", {
      headers: cookie ? { cookie: `${SESSION_COOKIE_NAME}=${cookie}` } : {},
    }),
    { params: Promise.resolve({}) },
  );

beforeAll(async () => {
  await bootstrapSystemData(prisma);
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe("system metrics", () => {
  it("reports plausible CPU, memory, disk and database numbers", async () => {
    const m = await getSystemMetrics();
    expect(m.cpu.cores).toBeGreaterThan(0);
    expect(m.cpu.usedPercent).toBeGreaterThanOrEqual(0);
    expect(m.cpu.usedPercent).toBeLessThanOrEqual(100);
    expect(m.cpu.loadAverage).toHaveLength(3);
    expect(m.memory.totalBytes).toBeGreaterThan(0);
    expect(m.memory.usedBytes + m.memory.availableBytes).toBe(
      m.memory.totalBytes,
    );
    expect(m.memory.usedPercent).toBeLessThanOrEqual(100);
    // The program's own volume always exists.
    const app = m.disks.find((d) => d.kind === "application");
    if (!app) throw new Error("no application volume reported");
    expect(app.totalBytes).toBeGreaterThan(0);
    expect(app.usedBytes + app.freeBytes).toBeLessThanOrEqual(app.totalBytes);
    expect(app.usedPercent).toBeLessThanOrEqual(100);
    expect(m.database?.sizeBytes).toBeGreaterThan(0);
    expect(m.process.rssBytes).toBeGreaterThan(0);
    expect(Date.parse(m.sampledAt)).not.toBeNaN();
    // No path of the host leaves the module.
    expect(JSON.stringify(m)).not.toContain(process.cwd());
  });

  it("is for people who may view settings only", async () => {
    expect((await call()).status).toBe(401);
    expect((await call(await sessionOf("PARTICIPANT"))).status).toBe(403);
    const ok = await call(await sessionOf("ADMIN"));
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.data.cpu.cores).toBeGreaterThan(0);
  });
});
