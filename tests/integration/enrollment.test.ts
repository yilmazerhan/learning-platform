import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import {
  ConflictError,
  NotFoundError,
  NotReadyError,
} from "@/server/http/handler";
import { ForbiddenError, loadAuthorizedUser } from "@/modules/authorization";
import {
  getCatalogCourse,
  listCatalog,
  openDraftVersion,
  transitionVersion,
  getCourse,
} from "@/modules/catalog";
import {
  assignCourse,
  cancelAssignment,
  dueReminder,
  enroll,
  homeFeed,
  listAssignments,
  searchAssignees,
  sendDueReminders,
} from "@/modules/enrollment";
import { listNotifications } from "@/modules/notifications";
import { canAccessVideo } from "@/modules/media";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { cleanup, created, person, publishedCourse } from "../support/courses";

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000);
const iso = (d: Date) => d.toISOString();
const ids = (list: { id: string }[]) => list.map((c) => c.id);

let teacher: Awaited<ReturnType<typeof person>>;
let admin: Awaited<ReturnType<typeof person>>;

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  teacher = await person("INSTRUCTOR");
  admin = await person("ADMIN");
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

async function group(name: string, members: string[] = []) {
  const g = await prisma.group.create({
    data: { key: `g-${randomUUID()}`, name },
  });
  created.groups.push(g.id);
  for (const userId of members)
    await prisma.userGroup.create({ data: { userId, groupId: g.id } });
  return g;
}
async function department(name: string) {
  const d = await prisma.department.create({
    data: { key: `d-${randomUUID()}`, name },
  });
  created.departments.push(d.id);
  return d;
}
const refresh = (userId: string) => loadAuthorizedUser(userId);

describe("the catalogue", () => {
  it("lists live courses only — a draft is not there", async () => {
    const reader = await person("PARTICIPANT");
    const live = await publishedCourse(teacher.authz, "Yayındaki kurs katalog");
    const { createCourse } = await import("@/modules/catalog");
    const draft = await createCourse(teacher.authz, {
      title: "Taslak katalog kurs",
    });
    created.courses.push(draft.id);
    const list = ids(await listCatalog(reader.authz));
    expect(list).toContain(live.id);
    expect(list).not.toContain(draft.id);
  });

  it("finds Turkish titles however they are typed", async () => {
    const reader = await person("PARTICIPANT");
    const a = await publishedCourse(teacher.authz, "İş Güvenliği Eğitimi");
    const b = await publishedCourse(teacher.authz, "Işık ve Çalışan Sağlığı");
    for (const q of [
      "is guvenligi",
      "IS GÜVENLİĞİ",
      "iş güvenliği",
      "İŞ GÜVENLİĞİ",
      "guven",
      "egitimi",
    ]) {
      expect(ids(await listCatalog(reader.authz, { q })), q).toContain(a.id);
    }
    for (const q of [
      "isik",
      "ışık",
      "IŞIK",
      "ISIK",
      "calisan",
      "ÇALIŞAN",
      "saglik",
    ]) {
      expect(ids(await listCatalog(reader.authz, { q })), q).toContain(b.id);
    }
    expect(
      ids(await listCatalog(reader.authz, { q: "is guvenligi" })),
    ).not.toContain(b.id);
  });

  it("matches description, outcomes and lesson titles, and needs every word", async () => {
    const reader = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Parola Hijyeni", {
      description: "Güçlü parola oluşturma",
      outcomes: ["Oltalama e-postasını tanır"],
      lessonTitle: "Çok faktörlü doğrulama",
    });
    expect(
      ids(await listCatalog(reader.authz, { q: "guclu parola" })),
    ).toContain(c.id);
    expect(ids(await listCatalog(reader.authz, { q: "oltalama" }))).toContain(
      c.id,
    );
    expect(
      ids(await listCatalog(reader.authz, { q: "faktorlu dogrulama" })),
    ).toContain(c.id);
    expect(
      ids(await listCatalog(reader.authz, { q: "parola kurbağa" })),
    ).not.toContain(c.id);
    expect(await listCatalog(reader.authz, { q: "zzzzyyyy" })).toEqual([]);
  });

  it("treats % and _ in a query as plain characters", async () => {
    const reader = await person("PARTICIPANT");
    await publishedCourse(teacher.authz, "Joker karakter kursu");
    expect(await listCatalog(reader.authz, { q: "%" })).toEqual([]);
    expect(await listCatalog(reader.authz, { q: "_" })).toEqual([]);
    expect(await listCatalog(reader.authz, { q: "\\" })).toEqual([]);
  });

  it("ranks a title match above a body match", async () => {
    const reader = await person("PARTICIPANT");
    const body = await publishedCourse(teacher.authz, "Zzz Genel", {
      description: "xqwv konusu burada geçer",
    });
    const title = await publishedCourse(teacher.authz, "Xqwv Başlıkta");
    const list = ids(await listCatalog(reader.authz, { q: "xqwv" }));
    expect(list.indexOf(title.id)).toBeLessThan(list.indexOf(body.id));
  });

  it("filters by category and level", async () => {
    const reader = await person("PARTICIPANT");
    const { createCategory } = await import("@/modules/catalog");
    const cat = await createCategory(admin.authz, {
      name: `Kategori ${randomUUID().slice(0, 6)}`,
    });
    const a = await publishedCourse(teacher.authz, "Kategorili ileri", {
      categoryId: cat.id,
      level: "ADVANCED",
    });
    const b = await publishedCourse(teacher.authz, "Kategorili başlangıç", {
      categoryId: cat.id,
    });
    expect(
      ids(await listCatalog(reader.authz, { categoryId: cat.id })).sort(),
    ).toEqual([a.id, b.id].sort());
    expect(
      ids(
        await listCatalog(reader.authz, {
          categoryId: cat.id,
          level: "ADVANCED",
        }),
      ),
    ).toEqual([a.id]);
    await prisma.course.updateMany({
      where: { categoryId: cat.id },
      data: { categoryId: null },
    });
    await prisma.category.delete({ where: { id: cat.id } });
  });

  it("hides an archived course", async () => {
    const reader = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Arşivlenecek katalog");
    await prisma.course.update({
      where: { id: c.id },
      data: { status: "ARCHIVED" },
    });
    expect(ids(await listCatalog(reader.authz))).not.toContain(c.id);
    await expect(getCatalogCourse(reader.authz, c.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("visibility rules", () => {
  it("a group-restricted course is invisible — in the list, in search, in detail, and to enrol — to non-members", async () => {
    const member = await person("PARTICIPANT");
    const outsider = await person("PARTICIPANT");
    const g = await group("Gizli grup", [member.user.id]);
    const c = await publishedCourse(teacher.authz, "Gizli Yönetim Kursu", {
      rules: [{ kind: "GROUP", targetId: g.id }],
    });
    const m = await refresh(member.user.id);
    expect(ids(await listCatalog(m))).toContain(c.id);
    expect(ids(await listCatalog(m, { q: "gizli yonetim" }))).toContain(c.id);
    expect((await getCatalogCourse(m, c.id)).title).toBe("Gizli Yönetim Kursu");

    expect(ids(await listCatalog(outsider.authz))).not.toContain(c.id);
    expect(
      ids(await listCatalog(outsider.authz, { q: "gizli yonetim" })),
    ).not.toContain(c.id);
    await expect(getCatalogCourse(outsider.authz, c.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(enroll(outsider.authz, c.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("a department rule works the same way", async () => {
    const dept = await department("Finans");
    const inside = await person("PARTICIPANT", { departmentId: dept.id });
    const outside = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Finans Gizlilik", {
      rules: [{ kind: "DEPARTMENT", targetId: dept.id }],
    });
    expect(ids(await listCatalog(inside.authz))).toContain(c.id);
    expect(ids(await listCatalog(outside.authz))).not.toContain(c.id);
  });

  it("an assignment opens a restricted course to the assignee, and cancelling closes it again", async () => {
    const outsider = await person("PARTICIPANT");
    const g = await group("Başka grup");
    const c = await publishedCourse(teacher.authz, "Atamayla Açılan", {
      rules: [{ kind: "GROUP", targetId: g.id }],
    });
    expect(ids(await listCatalog(outsider.authz))).not.toContain(c.id);
    const result = await assignCourse(admin.authz, {
      courseId: c.id,
      userIds: [outsider.user.id],
      groupIds: [],
    });
    expect(ids(await listCatalog(outsider.authz))).toContain(c.id);
    await cancelAssignment(admin.authz, result.assigned[0].enrollmentId);
    expect(ids(await listCatalog(outsider.authz))).not.toContain(c.id);
  });

  it("the course's own instructor sees it in the catalogue, whatever the rules", async () => {
    const g = await group("Yabancı grup");
    const c = await publishedCourse(teacher.authz, "Eğitmenin gizli kursu", {
      rules: [{ kind: "GROUP", targetId: g.id }],
    });
    expect(ids(await listCatalog(teacher.authz))).toContain(c.id);
  });
});

describe("enrolling yourself", () => {
  it("binds to the live version, is idempotent, and is audited", async () => {
    const p = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Kayıt kursu");
    const first = await enroll(p.authz, c.id);
    expect(first).toMatchObject({
      source: "SELF",
      status: "ACTIVE",
      versionNumber: 1,
      dueAt: null,
    });
    const again = await enroll(p.authz, c.id);
    expect(again.id).toBe(first.id);
    expect(
      await prisma.enrollment.count({
        where: { userId: p.user.id, courseId: c.id },
      }),
    ).toBe(1);
    const audit = await prisma.auditLog.findMany({
      where: { entityId: first.id },
    });
    expect(audit.map((a) => a.action)).toEqual(["ENROLLMENT_CREATED"]);
    expect((await getCatalogCourse(p.authz, c.id)).enrollment).toMatchObject({
      source: "SELF",
      status: "ACTIVE",
    });
  });

  it("a course that was never published cannot be joined", async () => {
    const p = await person("PARTICIPANT");
    const { createCourse } = await import("@/modules/catalog");
    const draft = await createCourse(teacher.authz, { title: "Henüz yok" });
    created.courses.push(draft.id);
    await expect(enroll(p.authz, draft.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("two simultaneous joins make one enrollment", async () => {
    const p = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Eşzamanlı kayıt");
    await Promise.allSettled([enroll(p.authz, c.id), enroll(p.authz, c.id)]);
    expect(
      await prisma.enrollment.count({
        where: { userId: p.user.id, courseId: c.id },
      }),
    ).toBe(1);
  });

  it("stays on its version when a newer one goes live; newcomers get the new one", async () => {
    const early = await person("PARTICIPANT");
    const late = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Sürümlü kayıt");
    const e1 = await enroll(early.authz, c.id);
    await openDraftVersion(teacher.authz, c.id);
    const v2 = await getCourse(teacher.authz, c.id);
    await transitionVersion(teacher.authz, c.id, {
      action: "PUBLISH",
      versionId: v2.version.id,
    });
    const e2 = await enroll(late.authz, c.id);
    expect(e1.versionNumber).toBe(1);
    expect(e2.versionNumber).toBe(2);
    expect(
      (await prisma.enrollment.findUniqueOrThrow({ where: { id: e1.id } }))
        .versionId,
    ).not.toBe(v2.version.id);
  });
});

describe("assigning", () => {
  it("needs the assign permission", async () => {
    const p = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Yetkisiz atama");
    await expect(
      assignCourse(p.authz, {
        courseId: c.id,
        userIds: [p.user.id],
        groupIds: [],
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignCourse(teacher.authz, {
        courseId: c.id,
        userIds: [p.user.id],
        groupIds: [],
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listAssignments(p.authz)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(searchAssignees(p.authz, "ab")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("assigns with a due date, notifies in-app and by e-mail, and audits each one", async () => {
    const a = await person("PARTICIPANT", { name: "Ayşe Atanan" });
    const b = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Atanacak kurs");
    const due = inDays(14);
    const r = await assignCourse(admin.authz, {
      courseId: c.id,
      userIds: [a.user.id, b.user.id],
      groupIds: [],
      dueAt: iso(due),
    });
    expect(r.assigned.map((x) => x.userId).sort()).toEqual(
      [a.user.id, b.user.id].sort(),
    );
    expect(r.skipped).toEqual([]);

    const row = await prisma.enrollment.findFirstOrThrow({
      where: { userId: a.user.id, courseId: c.id },
    });
    expect(row).toMatchObject({
      source: "ASSIGNED",
      status: "ACTIVE",
      assignedById: admin.user.id,
    });
    expect(row.dueAt?.getTime()).toBe(due.getTime());

    const note = (await listNotifications(a.user.id, "all")).find(
      (n) => n.type === "ASSIGNMENT_CREATED",
    );
    expect(note?.body).toContain("Atanacak kurs");
    const mail = await prisma.emailLog.findFirst({
      where: { userId: a.user.id, templateKey: "assignment_created" },
    });
    expect(mail).not.toBeNull();
    const audit = await prisma.auditLog.count({
      where: { action: "ENROLLMENT_ASSIGNED", entityId: row.id },
    });
    expect(audit).toBe(1);
  });

  it("does not assign the same course to the same person twice; a self-enrollment takes the assignment over", async () => {
    const a = await person("PARTICIPANT");
    const b = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Çift atama");
    await assignCourse(admin.authz, {
      courseId: c.id,
      userIds: [a.user.id],
      groupIds: [],
    });
    await enroll(b.authz, c.id);
    const r = await assignCourse(admin.authz, {
      courseId: c.id,
      userIds: [a.user.id, b.user.id],
      groupIds: [],
    });
    // a was already assigned (skipped); b had enrolled themselves and is
    // assigned now, on the same enrollment (see fix2-logic.test.ts, LOGIC-7).
    expect(r.assigned.map((x) => x.userId)).toEqual([b.user.id]);
    expect(r.skipped.map((s) => s.reason)).toEqual(["ALREADY_ENROLLED"]);
    expect(await prisma.enrollment.count({ where: { courseId: c.id } })).toBe(
      2,
    );
  });

  it("two assigners at once cannot create a duplicate", async () => {
    const a = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Yarışan atama");
    await Promise.allSettled([
      assignCourse(admin.authz, {
        courseId: c.id,
        userIds: [a.user.id],
        groupIds: [],
      }),
      assignCourse(admin.authz, {
        courseId: c.id,
        userIds: [a.user.id],
        groupIds: [],
      }),
    ]);
    expect(
      await prisma.enrollment.count({
        where: { userId: a.user.id, courseId: c.id },
      }),
    ).toBe(1);
    expect(
      await prisma.notification.count({
        where: { recipientId: a.user.id, type: "ASSIGNMENT_CREATED" },
      }),
    ).toBe(1);
  });

  it("will not assign to an inactive account", async () => {
    const off = await person("PARTICIPANT", {
      status: "DISABLED",
      name: "Pasif Kişi",
    });
    const c = await publishedCourse(teacher.authz, "Pasife atama");
    const r = await assignCourse(admin.authz, {
      courseId: c.id,
      userIds: [off.user.id],
      groupIds: [],
    });
    expect(r.assigned).toEqual([]);
    expect(r.skipped).toEqual([
      { userId: off.user.id, userName: "Pasif Kişi", reason: "INACTIVE" },
    ]);
    expect(
      await prisma.enrollment.count({ where: { userId: off.user.id } }),
    ).toBe(0);
  });

  it("expands a group to its current members, and only those", async () => {
    const m1 = await person("PARTICIPANT");
    const m2 = await person("PARTICIPANT");
    const late = await person("PARTICIPANT");
    const g = await group("Eğitim grubu", [m1.user.id, m2.user.id]);
    const c = await publishedCourse(teacher.authz, "Gruba atama");
    const r = await assignCourse(admin.authz, {
      courseId: c.id,
      userIds: [m1.user.id],
      groupIds: [g.id],
    });
    expect(r.assigned.map((x) => x.userId).sort()).toEqual(
      [m1.user.id, m2.user.id].sort(),
    );
    await prisma.userGroup.create({
      data: { userId: late.user.id, groupId: g.id },
    });
    expect(
      await prisma.enrollment.count({
        where: { userId: late.user.id, courseId: c.id },
      }),
    ).toBe(0);
  });

  it("rejects a due date in the past, and a course that is not live", async () => {
    const a = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Tarih kontrolü");
    await expect(
      assignCourse(admin.authz, {
        courseId: c.id,
        userIds: [a.user.id],
        groupIds: [],
        dueAt: iso(inDays(-1)),
      }),
    ).rejects.toBeInstanceOf(NotReadyError);
    const { createCourse } = await import("@/modules/catalog");
    const draft = await createCourse(teacher.authz, { title: "Yayında değil" });
    created.courses.push(draft.id);
    await expect(
      assignCourse(admin.authz, {
        courseId: draft.id,
        userIds: [a.user.id],
        groupIds: [],
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("works through a group-granted permission, and stops when the person leaves the group", async () => {
    const delegate = await person("PARTICIPANT");
    const target = await person("PARTICIPANT");
    const g = await group("Atayıcılar", [delegate.user.id]);
    const role = await prisma.role.create({
      data: { key: `ASSIGNER_${randomUUID().slice(0, 8)}`, name: "Atayıcı" },
    });
    const perm = await prisma.permission.findUniqueOrThrow({
      where: { key: "ENROLLMENT_ASSIGN" },
    });
    await prisma.rolePermission.create({
      data: { roleId: role.id, permissionId: perm.id },
    });
    await prisma.groupRole.create({ data: { groupId: g.id, roleId: role.id } });
    const c = await publishedCourse(teacher.authz, "Delege atama");
    try {
      const r = await assignCourse(await refresh(delegate.user.id), {
        courseId: c.id,
        userIds: [target.user.id],
        groupIds: [],
      });
      expect(r.assigned).toHaveLength(1);
      await prisma.userGroup.delete({
        where: { userId_groupId: { userId: delegate.user.id, groupId: g.id } },
      });
      const another = await person("PARTICIPANT");
      await expect(
        assignCourse(await refresh(delegate.user.id), {
          courseId: c.id,
          userIds: [another.user.id],
          groupIds: [],
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    } finally {
      await prisma.groupRole.deleteMany({ where: { roleId: role.id } });
      await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
      await prisma.role.delete({ where: { id: role.id } });
    }
  });

  it("cancels an assignment, tells the person, allows a fresh assignment afterwards, and refuses twice", async () => {
    const a = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "İptal kursu");
    const r = await assignCourse(admin.authz, {
      courseId: c.id,
      userIds: [a.user.id],
      groupIds: [],
    });
    const id = r.assigned[0].enrollmentId;
    const cancelled = await cancelAssignment(admin.authz, id, "Yanlışlıkla");
    expect(cancelled.status).toBe("CANCELLED");
    expect(
      (await listNotifications(a.user.id, "all")).map((n) => n.type),
    ).toContain("ASSIGNMENT_CANCELLED");
    expect(
      await prisma.emailLog.count({
        where: { userId: a.user.id, templateKey: "assignment_cancelled" },
      }),
    ).toBe(1);
    expect(
      (
        await prisma.auditLog.findFirstOrThrow({
          where: { entityId: id, action: "ENROLLMENT_CANCELLED" },
        })
      ).metadata,
    ).toMatchObject({ reason: "Yanlışlıkla" });
    await expect(cancelAssignment(admin.authz, id)).rejects.toBeInstanceOf(
      ConflictError,
    );

    const again = await assignCourse(admin.authz, {
      courseId: c.id,
      userIds: [a.user.id],
      groupIds: [],
    });
    expect(again.assigned).toHaveLength(1);
  });

  it("cannot cancel a completed assignment", async () => {
    const a = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Tamam kursu");
    const r = await assignCourse(admin.authz, {
      courseId: c.id,
      userIds: [a.user.id],
      groupIds: [],
    });
    await prisma.enrollment.update({
      where: { id: r.assigned[0].enrollmentId },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    await expect(
      cancelAssignment(admin.authz, r.assigned[0].enrollmentId),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("a holder of the assign permission can cancel a self-chosen enrollment: audited, told in-app only, access closed; others cannot", async () => {
    const b = await person("PARTICIPANT");
    const other = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Kendi kaydı kursu");
    const self = await enroll(b.authz, c.id);

    await expect(cancelAssignment(other.authz, self.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    const row = await cancelAssignment(
      admin.authz,
      self.id,
      "Artık uygun değil",
    );
    expect(row).toMatchObject({
      id: self.id,
      status: "CANCELLED",
      source: "SELF",
    });
    expect(
      (await prisma.enrollment.findUniqueOrThrow({ where: { id: self.id } }))
        .cancelledById,
    ).toBe(admin.user.id);
    const audit = await prisma.auditLog.findMany({
      where: { entityId: self.id, action: "ENROLLMENT_CANCELLED" },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0].metadata).toMatchObject({ source: "SELF" });

    const note = await prisma.notification.findFirstOrThrow({
      where: { recipientId: b.user.id, type: "ASSIGNMENT_CANCELLED" },
    });
    expect(note.title).toBe("Eğitim kaydınız iptal edildi");
    // No "assignment" mail for something that was never assigned.
    expect(
      await prisma.emailLog.count({
        where: { toAddress: b.user.email, templateKey: "assignment_cancelled" },
      }),
    ).toBe(0);

    expect(ids((await homeFeed(b.authz)).inProgress)).not.toContain(c.id);
    await expect(cancelAssignment(admin.authz, self.id)).rejects.toBeInstanceOf(
      ConflictError,
    );
    // An id that is no enrollment at all is still a 404.
    await expect(
      cancelAssignment(admin.authz, randomUUID()),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("lists assignments with filters and flags the overdue ones", async () => {
    const a = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Liste kursu");
    const r = await assignCourse(admin.authz, {
      courseId: c.id,
      userIds: [a.user.id],
      groupIds: [],
      dueAt: iso(inDays(3)),
    });
    await prisma.enrollment.update({
      where: { id: r.assigned[0].enrollmentId },
      data: { dueAt: inDays(-1) },
    });
    const overdue = await listAssignments(admin.authz, {
      overdue: true,
      courseId: c.id,
    });
    expect(overdue.map((x) => x.userId)).toEqual([a.user.id]);
    expect(overdue[0]).toMatchObject({
      overdue: true,
      userName: a.user.displayName,
    });
    expect(
      await listAssignments(admin.authz, {
        status: "COMPLETED",
        courseId: c.id,
      }),
    ).toEqual([]);
  });

  it("searches people and groups", async () => {
    const uniq = randomUUID().slice(0, 8);
    const p = await person("PARTICIPANT", { name: `Aranan ${uniq}` });
    const g = await group(`Aranan grup ${uniq}`, [p.user.id]);
    const r = await searchAssignees(admin.authz, uniq);
    expect(r.users.map((u) => u.id)).toContain(p.user.id);
    expect(r.groups).toEqual([{ id: g.id, name: g.name, memberCount: 1 }]);
    expect(await searchAssignees(admin.authz, "a")).toEqual({
      users: [],
      groups: [],
    });
  });
});

describe("the home feed", () => {
  it("separates assigned from chosen, orders by due date, and leaves out what is already joined", async () => {
    const p = await person("PARTICIPANT");
    const soon = await publishedCourse(teacher.authz, "Yakın tarihli");
    const later = await publishedCourse(teacher.authz, "Uzak tarihli");
    const own = await publishedCourse(teacher.authz, "Kendi seçtiğim");
    const fresh = await publishedCourse(teacher.authz, "Yepyeni kurs");
    await assignCourse(admin.authz, {
      courseId: later.id,
      userIds: [p.user.id],
      groupIds: [],
      dueAt: iso(inDays(30)),
    });
    await assignCourse(admin.authz, {
      courseId: soon.id,
      userIds: [p.user.id],
      groupIds: [],
      dueAt: iso(inDays(5)),
    });
    await enroll(p.authz, own.id);
    const feed = await homeFeed(p.authz);
    expect(feed.assigned.map((e) => e.courseId)).toEqual([soon.id, later.id]);
    expect(feed.inProgress.map((e) => e.courseId)).toEqual([own.id]);
    const news = feed.newCourses.map((c) => c.id);
    expect(news).toContain(fresh.id);
    for (const joined of [soon.id, later.id, own.id])
      expect(news).not.toContain(joined);
  });
});

describe("watching a video", () => {
  it("is open to a person enrolled in a version that contains it — and to no one else", async () => {
    const enrolled = await person("PARTICIPANT");
    const stranger = await person("PARTICIPANT");
    const c = await publishedCourse(teacher.authz, "Video erişimi");
    const video = await prisma.video.findUniqueOrThrow({
      where: { id: c.videoId },
    });
    expect(await canAccessVideo(enrolled.authz, video)).toBe(false);
    const e = await enroll(enrolled.authz, c.id);
    expect(await canAccessVideo(enrolled.authz, video)).toBe(true);
    expect(await canAccessVideo(stranger.authz, video)).toBe(false);
    await prisma.enrollment.update({
      where: { id: e.id },
      data: { status: "CANCELLED" },
    });
    expect(await canAccessVideo(enrolled.authz, video)).toBe(false);
  });
});

describe("which reminder is due", () => {
  const due = new Date("2030-06-30T12:00:00Z");
  const created0 = new Date("2030-06-01T12:00:00Z");
  const at = (d: string) => new Date(d);
  it("follows the schedule", () => {
    expect(config.REMINDER_FIRST_DAYS).toBe(7);
    expect(config.REMINDER_FINAL_DAYS).toBe(1);
    const e = { dueAt: due, createdAt: created0 };
    expect(dueReminder(e, at("2030-06-22T12:00:00Z"))).toBeNull();
    expect(dueReminder(e, at("2030-06-23T12:00:00Z"))).toBe("FIRST");
    expect(dueReminder(e, at("2030-06-28T00:00:00Z"))).toBe("FIRST");
    expect(dueReminder(e, at("2030-06-29T12:00:00Z"))).toBe("FINAL");
    expect(dueReminder(e, at("2030-06-30T11:59:00Z"))).toBe("FINAL");
    expect(dueReminder(e, at("2030-06-30T12:00:00Z"))).toBe("OVERDUE");
    expect(dueReminder(e, at("2030-07-15T00:00:00Z"))).toBe("OVERDUE");
  });
  it("skips a stage that had already passed when the assignment was made", () => {
    const lateAssign = { dueAt: due, createdAt: at("2030-06-27T12:00:00Z") };
    expect(dueReminder(lateAssign, at("2030-06-28T00:00:00Z"))).toBeNull();
    expect(dueReminder(lateAssign, at("2030-06-29T12:00:00Z"))).toBe("FINAL");
    const lastMinute = { dueAt: due, createdAt: at("2030-06-30T00:00:00Z") };
    expect(dueReminder(lastMinute, at("2030-06-30T06:00:00Z"))).toBeNull();
    expect(dueReminder(lastMinute, at("2030-06-30T12:00:00Z"))).toBe("OVERDUE");
  });
  it("sends only the latest stage when the scheduler was away", () => {
    const e = { dueAt: due, createdAt: created0 };
    expect(dueReminder(e, at("2030-06-29T13:00:00Z"))).toBe("FINAL");
  });
});

describe("sending reminders", () => {
  async function dueAssignment(dueAt: Date, createdAt: Date = inDays(-30)) {
    const p = await person("PARTICIPANT");
    const c = await publishedCourse(
      teacher.authz,
      `Hatırlatma ${randomUUID().slice(0, 6)}`,
    );
    const r = await assignCourse(admin.authz, {
      courseId: c.id,
      userIds: [p.user.id],
      groupIds: [],
      dueAt: iso(inDays(20)),
    });
    const id = r.assigned[0].enrollmentId;
    await prisma.enrollment.update({
      where: { id },
      data: { dueAt, createdAt },
    });
    return { p, c, id };
  }
  const notes = (
    userId: string,
    type: "ASSIGNMENT_DUE_SOON" | "ASSIGNMENT_OVERDUE",
  ) => prisma.notification.count({ where: { recipientId: userId, type } });

  it("sends the first, final and overdue reminders once each, however often it runs", async () => {
    const due = inDays(6);
    const { p } = await dueAssignment(due);
    await sendDueReminders(new Date());
    await sendDueReminders(new Date());
    expect(await notes(p.user.id, "ASSIGNMENT_DUE_SOON")).toBe(1);
    expect(
      await prisma.emailLog.count({
        where: { userId: p.user.id, templateKey: "assignment_due_soon" },
      }),
    ).toBe(1);

    const finalDay = new Date(due.getTime() - 12 * 3_600_000);
    await sendDueReminders(finalDay);
    await sendDueReminders(finalDay);
    expect(await notes(p.user.id, "ASSIGNMENT_DUE_SOON")).toBe(2);

    const after = new Date(due.getTime() + 3_600_000);
    await sendDueReminders(after);
    await sendDueReminders(after);
    expect(await notes(p.user.id, "ASSIGNMENT_OVERDUE")).toBe(1);
    expect(
      await prisma.emailLog.count({
        where: { userId: p.user.id, templateKey: "assignment_overdue" },
      }),
    ).toBe(1);
  });

  it("two schedulers firing together still send once", async () => {
    const { p } = await dueAssignment(inDays(5));
    await Promise.all([
      sendDueReminders(new Date()),
      sendDueReminders(new Date()),
      sendDueReminders(new Date()),
    ]);
    expect(await notes(p.user.id, "ASSIGNMENT_DUE_SOON")).toBe(1);
  });

  it("sends nothing for a completed or cancelled assignment, a disabled account, or no due date", async () => {
    const done = await dueAssignment(inDays(-2));
    await prisma.enrollment.update({
      where: { id: done.id },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    const cancelled = await dueAssignment(inDays(-2));
    await cancelAssignment(admin.authz, cancelled.id);
    const disabled = await dueAssignment(inDays(-2));
    await prisma.user.update({
      where: { id: disabled.p.user.id },
      data: { status: "DISABLED" },
    });
    const noDue = await dueAssignment(inDays(-2));
    await prisma.enrollment.update({
      where: { id: noDue.id },
      data: { dueAt: null },
    });
    await sendDueReminders(new Date());
    for (const x of [done, cancelled, disabled, noDue]) {
      expect(await notes(x.p.user.id, "ASSIGNMENT_OVERDUE"), x.id).toBe(0);
      expect(await notes(x.p.user.id, "ASSIGNMENT_DUE_SOON"), x.id).toBe(0);
    }
  });

  it("marks an assignment overdue on the home feed once its date passes", async () => {
    const { p } = await dueAssignment(inDays(-1));
    const feed = await homeFeed(p.authz);
    expect(feed.assigned[0].overdue).toBe(true);
  });
});
