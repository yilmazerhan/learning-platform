// @vitest-environment node
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { verifyAuditChain, writeAudit } from "@/modules/audit";
import { listCatalog } from "@/modules/catalog";
import { verifyCertificate } from "@/modules/certificates";
import { runReport } from "@/modules/reports";
import { NotFoundError } from "@/server/http/handler";
import { cleanup, person } from "../support/courses";

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

const guard = (on: boolean) =>
  prisma.$executeRawUnsafe(
    `ALTER TABLE "AuditLog" ${on ? "ENABLE" : "DISABLE"} TRIGGER audit_immutable_guard`,
  );

describe("the audit chain", () => {
  it("links every row, even when many are written at once", async () => {
    const before = (await verifyAuditChain()).rows;
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        writeAudit({
          action: "CHAIN_TEST",
          entityType: "Test",
          entityId: String(i),
          metadata: { i },
        }),
      ),
    );
    const result = await verifyAuditChain();
    expect(result.ok).toBe(true);
    expect(result.rows).toBe(before + 25);
    expect(result.headHash).toMatch(/^[0-9a-f]{64}$/);
    const rows = await prisma.auditLog.findMany({
      where: { action: "CHAIN_TEST" },
      orderBy: { seq: "asc" },
    });
    expect(new Set(rows.map((r) => r.seq)).size).toBe(rows.length);
    for (let i = 1; i < rows.length; i++)
      expect(rows[i].seq).toBeGreaterThan(rows[i - 1].seq ?? 0);
  });

  it("cannot be rewritten or shortened through the application", async () => {
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { action: "CHAIN_TEST" },
    });
    await expect(
      prisma.auditLog.update({
        where: { id: row.id },
        data: { action: "FORGED" },
      }),
    ).rejects.toThrow(/cannot be modified/);
    await expect(
      prisma.auditLog.delete({ where: { id: row.id } }),
    ).rejects.toThrow(/cannot be deleted/);
    await expect(
      prisma.auditLog.deleteMany({ where: { action: "CHAIN_TEST" } }),
    ).rejects.toThrow(/cannot be deleted/);
    expect((await verifyAuditChain()).ok).toBe(true);
  });

  it("still lets a user be removed (the foreign key blanks the actor, not the record)", async () => {
    const p = await person("PARTICIPANT");
    await writeAudit({
      actorId: p.user.id,
      actorEmail: p.user.email,
      action: "CHAIN_TEST",
      entityType: "Test",
    });
    await prisma.user.delete({ where: { id: p.user.id } });
    expect((await verifyAuditChain()).ok).toBe(true);
  });

  it("names the first broken row when one is edited behind the application's back", async () => {
    const target = await prisma.auditLog.findFirstOrThrow({
      where: { action: "CHAIN_TEST", entityId: "10" },
    });
    await guard(false);
    try {
      await prisma.$executeRaw`UPDATE "AuditLog" SET action = 'FORGED' WHERE id = ${target.id}`;
      const broken = await verifyAuditChain();
      expect(broken.ok).toBe(false);
      expect(broken.brokenAt).toMatchObject({
        id: Number(target.id),
        reason: "hash",
      });
      expect(broken.brokenAt?.seq).toBe(Number(target.seq));
      await prisma.$executeRaw`UPDATE "AuditLog" SET action = 'CHAIN_TEST' WHERE id = ${target.id}`;
    } finally {
      await guard(true);
    }
    expect((await verifyAuditChain()).ok).toBe(true);
  });

  it("notices a removed row as a gap", async () => {
    const target = await prisma.auditLog.findFirstOrThrow({
      where: { action: "CHAIN_TEST", entityId: "11" },
    });
    await guard(false);
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "AuditLog" DISABLE TRIGGER audit_chain_before_insert`,
    );
    try {
      await prisma.$executeRaw`DELETE FROM "AuditLog" WHERE id = ${target.id}`;
      const broken = await verifyAuditChain();
      expect(broken.ok).toBe(false);
      expect(broken.brokenAt?.reason).toBe("gap");
      await prisma.$executeRaw`INSERT INTO "AuditLog" (id, "actorEmail", action, "entityType", "entityId", metadata, "createdAt", seq, "prevHash", hash)
        VALUES (${target.id}, ${target.actorEmail}, ${target.action}, ${target.entityType}, ${target.entityId}, ${JSON.stringify(target.metadata)}::jsonb, ${target.createdAt}, ${target.seq}, ${target.prevHash}, ${target.hash})`;
    } finally {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "AuditLog" ENABLE TRIGGER audit_chain_before_insert`,
      );
      await guard(true);
    }
    expect((await verifyAuditChain()).ok).toBe(true);
  });
});

describe("hostile input", () => {
  const attacks = [
    "' OR 1=1 --",
    '"; DROP TABLE "User"; --',
    "%' OR '%'='",
    "\\'; SELECT pg_sleep(5); --",
    '1; DELETE FROM "Course"',
    "\u0000",
  ];

  it("is only ever data in catalogue search and reports", async () => {
    const p = await person("PARTICIPANT");
    const admin = await person("ADMIN");
    const users = await prisma.user.count();
    for (const q of attacks) {
      const started = Date.now();
      expect(await listCatalog(p.authz, { q }), q).toEqual([]);
      const r = await runReport(admin.authz, "progress", { q });
      expect(Array.isArray(r.rows)).toBe(true);
      expect(Date.now() - started).toBeLessThan(4000);
    }
    expect(await prisma.user.count()).toBe(users);
  });

  it("is only data when checking a certificate number", async () => {
    for (const n of attacks)
      await expect(verifyCertificate(n)).rejects.toBeInstanceOf(NotFoundError);
  });
});
