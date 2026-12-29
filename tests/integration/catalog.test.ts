import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { ConflictError, NotFoundError } from "@/server/http/handler";
import {
  ForbiddenError,
  loadAuthorizedUser,
  type AuthorizedUser,
} from "@/modules/authorization";
import {
  addInstructor,
  addLesson,
  addSection,
  createCategory,
  deleteCategory,
  updateCategory,
  listCategories,
  createCourse,
  deleteLesson,
  deleteOrArchiveCourse,
  deleteSection,
  getCourse,
  listCourses,
  removeInstructor,
  renameSection,
  reorderOutline,
  updateLesson,
  updateVersion,
  updateVersionSchema,
} from "@/modules/catalog";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";

const createdUserIds: string[] = [];
const createdCourseIds: string[] = [];

async function actor(roleKey: "ADMIN" | "INSTRUCTOR" | "PARTICIPANT") {
  const user = await prisma.user.create({
    data: {
      email: `catalog-${randomUUID()}@editortest.local`,
      displayName: `Catalog ${roleKey}`,
      firstName: "Catalog",
      lastName: roleKey,
      authProvider: "LOCAL",
      passwordHash: "argon2id$fake$hash$for$testing",
    },
  });
  createdUserIds.push(user.id);
  const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  return { user, authz: await loadAuthorizedUser(user.id) };
}

async function newCourse(authz: AuthorizedUser, title = "Bilgi Güvenliği") {
  const course = await createCourse(authz, { title });
  createdCourseIds.push(course.id);
  return course;
}

beforeAll(async () => {
  await bootstrapSystemData(prisma);
});

afterAll(async () => {
  await prisma.course.updateMany({
    where: { id: { in: createdCourseIds } },
    data: { currentVersionId: null },
  });
  await prisma.course.deleteMany({ where: { id: { in: createdCourseIds } } });
  await prisma.category.deleteMany({
    where: { key: { startsWith: "test-kategori" } },
  });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.$disconnect();
});

describe("creating a course", () => {
  it("opens version 1 as a draft with the creator as owner and instructor", async () => {
    const { user, authz } = await actor("INSTRUCTOR");
    const course = await newCourse(authz, "Yeni Kurs");
    expect(course.owner.id).toBe(user.id);
    expect(course.instructors.map((i) => i.id)).toEqual([user.id]);
    expect(course.version).toMatchObject({
      number: 1,
      status: "DRAFT",
      title: "Yeni Kurs",
      passRate: 80,
    });
    expect(course.editable).toBe(true);
    expect(course.deletable).toBe(true);
    expect(course.sections).toEqual([]);
  });

  it("is refused to a participant", async () => {
    const { authz } = await actor("PARTICIPANT");
    await expect(createCourse(authz, { title: "x" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("audits the creation", async () => {
    const { user, authz } = await actor("INSTRUCTOR");
    const course = await newCourse(authz);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: {
        action: "COURSE_CREATED",
        entityId: course.id,
        actorId: user.id,
      },
    });
    expect(audit).toBeTruthy();
  });
});

describe("who can touch which course", () => {
  it("another instructor can neither read nor edit it, even by id", async () => {
    const owner = await actor("INSTRUCTOR");
    const other = await actor("INSTRUCTOR");
    const course = await newCourse(owner.authz);

    await expect(getCourse(other.authz, course.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      addSection(other.authz, course.id, { title: "x" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      updateVersion(other.authz, course.id, { title: "Ele geçirildi" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      deleteOrArchiveCourse(other.authz, course.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await getCourse(owner.authz, course.id)).version.title).toBe(
      "Bilgi Güvenliği",
    );
  });

  it("an admin reaches every course", async () => {
    const owner = await actor("INSTRUCTOR");
    const admin = await actor("ADMIN");
    const course = await newCourse(owner.authz);
    const updated = await updateVersion(admin.authz, course.id, {
      title: "Admin düzeltti",
    });
    expect(updated.version.title).toBe("Admin düzeltti");
  });

  it("a co-instructor can edit; removing them takes it away; the owner cannot be removed", async () => {
    const owner = await actor("INSTRUCTOR");
    const helper = await actor("INSTRUCTOR");
    const course = await newCourse(owner.authz);

    await addInstructor(owner.authz, course.id, helper.user.id);
    const helperAuthz = await loadAuthorizedUser(helper.user.id);
    await addSection(helperAuthz, course.id, { title: "Giriş" });

    await removeInstructor(owner.authz, course.id, helper.user.id);
    await expect(
      addSection(helperAuthz, course.id, { title: "x" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      removeInstructor(owner.authz, course.id, owner.user.id),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("lists only the courses a person teaches, all of them for an admin", async () => {
    const a = await actor("INSTRUCTOR");
    const b = await actor("INSTRUCTOR");
    const admin = await actor("ADMIN");
    const mine = await newCourse(a.authz, "Benim");
    const theirs = await newCourse(b.authz, "Onun");

    const aList = (await listCourses(a.authz)).map((c) => c.id);
    expect(aList).toContain(mine.id);
    expect(aList).not.toContain(theirs.id);
    const adminList = (await listCourses(admin.authz)).map((c) => c.id);
    expect(adminList).toEqual(expect.arrayContaining([mine.id, theirs.id]));
  });

  it("says per row whether the viewer may edit and delete it", async () => {
    const a = await actor("INSTRUCTOR");
    const admin = await actor("ADMIN");
    const mine = await newCourse(a.authz, "Satir yetkisi");
    const own = (await listCourses(a.authz)).find((c) => c.id === mine.id);
    expect(own).toMatchObject({ canEdit: true, canDelete: true });
    // An administrator reaches every course; an instructor listed by the admin is not the owner.
    const seenByAdmin = (await listCourses(admin.authz)).find(
      (c) => c.id === mine.id,
    );
    expect(seenByAdmin).toMatchObject({ canEdit: true, canDelete: true });
  });
});

describe("version details", () => {
  it("saves title, description, outcomes, level, pass mark and visibility rules", async () => {
    const { authz } = await actor("INSTRUCTOR");
    const dept = await prisma.department.create({
      data: { key: `d-${randomUUID()}`, name: "Satış Departmanı" },
    });
    const course = await newCourse(authz);
    const updated = await updateVersion(authz, course.id, {
      description: "Açıklama",
      outcomes: ["Parola politikasını bilir", "Oltalamayı tanır"],
      level: "INTERMEDIATE",
      passRate: 70,
      restricted: true,
      rules: [{ kind: "DEPARTMENT", targetId: dept.id }],
    });
    expect(updated.version).toMatchObject({
      description: "Açıklama",
      outcomes: ["Parola politikasını bilir", "Oltalamayı tanır"],
      level: "INTERMEDIATE",
      passRate: 70,
      restricted: true,
    });
    expect(updated.version.rules).toEqual([
      { kind: "DEPARTMENT", targetId: dept.id, label: "Satış Departmanı" },
    ]);
    await prisma.courseVisibilityRule.deleteMany({
      where: { targetId: dept.id },
    });
    await prisma.department.delete({ where: { id: dept.id } });
  });

  it("validates input: pass mark range, unknown fields, empty title", () => {
    expect(updateVersionSchema.safeParse({ passRate: 0 }).success).toBe(false);
    expect(updateVersionSchema.safeParse({ passRate: 101 }).success).toBe(
      false,
    );
    expect(updateVersionSchema.safeParse({ passRate: 80 }).success).toBe(true);
    expect(updateVersionSchema.safeParse({ title: "  " }).success).toBe(false);
    expect(updateVersionSchema.safeParse({ status: "PUBLISHED" }).success).toBe(
      false,
    );
  });

  it("refuses changes once the version is no longer a draft", async () => {
    const { authz } = await actor("INSTRUCTOR");
    const course = await newCourse(authz);
    for (const status of ["IN_REVIEW", "APPROVED", "PUBLISHED"] as const) {
      await prisma.courseVersion.update({
        where: { id: course.version.id },
        data: { status },
      });
      await expect(
        updateVersion(authz, course.id, { title: "x" }),
      ).rejects.toBeInstanceOf(ConflictError);
      await expect(
        addSection(authz, course.id, { title: "x" }),
      ).rejects.toBeInstanceOf(ConflictError);
    }
    await prisma.courseVersion.update({
      where: { id: course.version.id },
      data: { status: "CHANGES_REQUESTED" },
    });
    await expect(
      updateVersion(authz, course.id, { title: "Düzeltildi" }),
    ).resolves.toBeTruthy();
  });
});

describe("the outline", () => {
  it("adds, renames and removes sections and lessons, keeping positions contiguous", async () => {
    const { authz } = await actor("INSTRUCTOR");
    let course = await newCourse(authz);
    course = await addSection(authz, course.id, { title: "Bölüm 1" });
    course = await addSection(authz, course.id, { title: "Bölüm 2" });
    const [s1, s2] = course.sections;
    course = await addLesson(authz, course.id, s1.id, { title: "Ders A" });
    course = await addLesson(authz, course.id, s1.id, { title: "Ders B" });
    course = await addLesson(authz, course.id, s1.id, { title: "Ders C" });
    expect(course.sections[0].lessons.map((l) => l.position)).toEqual([
      0, 1, 2,
    ]);

    course = await renameSection(authz, course.id, s2.id, {
      title: "Gelişmiş",
    });
    expect(course.sections[1].title).toBe("Gelişmiş");

    const lessonB = course.sections[0].lessons[1];
    course = await updateLesson(authz, course.id, lessonB.id, {
      title: "Ders B (yeni)",
    });
    course = await deleteLesson(authz, course.id, lessonB.id);
    expect(
      course.sections[0].lessons.map((l) => [l.title, l.position]),
    ).toEqual([
      ["Ders A", 0],
      ["Ders C", 1],
    ]);

    course = await deleteSection(authz, course.id, s1.id);
    expect(course.sections.map((s) => [s.title, s.position])).toEqual([
      ["Gelişmiş", 0],
    ]);
  });

  it("gives every lesson its own stable key", async () => {
    const { authz } = await actor("INSTRUCTOR");
    let course = await newCourse(authz);
    course = await addSection(authz, course.id, { title: "S" });
    course = await addLesson(authz, course.id, course.sections[0].id, {
      title: "1",
    });
    course = await addLesson(authz, course.id, course.sections[0].id, {
      title: "2",
    });
    const keys = course.sections[0].lessons.map((l) => l.lessonKey);
    expect(new Set(keys).size).toBe(2);
  });

  it("reorders sections and moves a lesson between sections in one step", async () => {
    const { authz } = await actor("INSTRUCTOR");
    let course = await newCourse(authz);
    course = await addSection(authz, course.id, { title: "A" });
    course = await addSection(authz, course.id, { title: "B" });
    const [a, b] = course.sections;
    course = await addLesson(authz, course.id, a.id, { title: "a1" });
    course = await addLesson(authz, course.id, a.id, { title: "a2" });
    course = await addLesson(authz, course.id, b.id, { title: "b1" });
    const [a1, a2] = course.sections[0].lessons;
    const [b1] = course.sections[1].lessons;

    course = await reorderOutline(authz, course.id, {
      sections: [
        { id: b.id, lessonIds: [a2.id, b1.id] },
        { id: a.id, lessonIds: [a1.id] },
      ],
    });
    expect(
      course.sections.map((s) => [s.title, s.lessons.map((l) => l.title)]),
    ).toEqual([
      ["B", ["a2", "b1"]],
      ["A", ["a1"]],
    ]);
  });

  it("rejects a reorder that drops, duplicates or invents content (stale client)", async () => {
    const { authz } = await actor("INSTRUCTOR");
    let course = await newCourse(authz);
    course = await addSection(authz, course.id, { title: "A" });
    course = await addLesson(authz, course.id, course.sections[0].id, {
      title: "a1",
    });
    const s = course.sections[0];
    const l = s.lessons[0];

    await expect(
      reorderOutline(authz, course.id, {
        sections: [{ id: s.id, lessonIds: [] }],
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      reorderOutline(authz, course.id, {
        sections: [{ id: s.id, lessonIds: [l.id, l.id] }],
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      reorderOutline(authz, course.id, {
        sections: [
          { id: s.id, lessonIds: [l.id] },
          { id: randomUUID(), lessonIds: [] },
        ],
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(
      (await getCourse(authz, course.id)).sections[0].lessons,
    ).toHaveLength(1);
  });

  it("will not touch another course's section or lesson through a guessed id", async () => {
    const one = await actor("INSTRUCTOR");
    const two = await actor("INSTRUCTOR");
    let mine = await newCourse(one.authz);
    mine = await addSection(one.authz, mine.id, { title: "Benim bölümüm" });
    let theirs = await newCourse(two.authz);
    theirs = await addSection(two.authz, theirs.id, { title: "Onun bölümü" });
    theirs = await addLesson(two.authz, theirs.id, theirs.sections[0].id, {
      title: "Onun dersi",
    });

    await expect(
      renameSection(one.authz, mine.id, theirs.sections[0].id, { title: "x" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      updateLesson(one.authz, mine.id, theirs.sections[0].lessons[0].id, {
        title: "x",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      deleteLesson(one.authz, mine.id, theirs.sections[0].lessons[0].id),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("deleting and archiving", () => {
  it("deletes a never-published course outright", async () => {
    const { authz } = await actor("INSTRUCTOR");
    const course = await newCourse(authz);
    await expect(deleteOrArchiveCourse(authz, course.id)).resolves.toEqual({
      result: "DELETED",
    });
    expect(
      await prisma.course.findUnique({ where: { id: course.id } }),
    ).toBeNull();
    expect(
      await prisma.courseVersion.count({ where: { courseId: course.id } }),
    ).toBe(0);
  });

  it("archives a course that has been published, keeping its history", async () => {
    const { authz } = await actor("INSTRUCTOR");
    const course = await newCourse(authz);
    await prisma.courseVersion.update({
      where: { id: course.version.id },
      data: { status: "PUBLISHED", publishedAt: new Date() },
    });
    expect((await getCourse(authz, course.id)).deletable).toBe(false);
    await expect(deleteOrArchiveCourse(authz, course.id)).resolves.toEqual({
      result: "ARCHIVED",
    });
    const row = await prisma.course.findUniqueOrThrow({
      where: { id: course.id },
    });
    expect(row.status).toBe("ARCHIVED");
    expect(
      await prisma.courseVersion.count({ where: { courseId: course.id } }),
    ).toBe(1);
  });
});

describe("categories", () => {
  it("only an admin may create one, and names are unique", async () => {
    const admin = await actor("ADMIN");
    const instructor = await actor("INSTRUCTOR");
    const name = `Test Kategori ${randomUUID().slice(0, 6)}`;
    const created = await createCategory(admin.authz, { name });
    expect(created.key.startsWith("test-kategori")).toBe(true);
    await expect(createCategory(admin.authz, { name })).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(
      createCategory(instructor.authz, { name: `${name} 2` }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("can be renamed and reordered, keeping its key; names cannot clash", async () => {
    const admin = await actor("ADMIN");
    const instructor = await actor("INSTRUCTOR");
    const tag = randomUUID().slice(0, 6);
    const a = await createCategory(admin.authz, { name: `Ilk ${tag}` });
    const b = await createCategory(admin.authz, { name: `Ikinci ${tag}` });
    const renamed = await updateCategory(admin.authz, a.id, {
      name: `Yeni Ad ${tag}`,
      position: 7,
    });
    expect(renamed).toMatchObject({
      key: a.key,
      name: `Yeni Ad ${tag}`,
      position: 7,
      courseCount: 0,
    });
    await expect(
      updateCategory(admin.authz, b.id, { name: `yeni ad ${tag}` }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      updateCategory(instructor.authz, a.id, { name: "x" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await deleteCategory(admin.authz, a.id);
    await deleteCategory(admin.authz, b.id);
  });

  it("is deleted only while empty, and the count shows its courses", async () => {
    const admin = await actor("ADMIN");
    const instructor = await actor("INSTRUCTOR");
    const category = await createCategory(admin.authz, {
      name: `Dolu ${randomUUID().slice(0, 6)}`,
    });
    const course = await createCourse(instructor.authz, {
      title: "Kategorili kurs",
      categoryId: category.id,
    });
    createdCourseIds.push(course.id);
    const listed = (await listCategories()).find((c) => c.id === category.id);
    expect(listed?.courseCount).toBe(1);
    await expect(
      deleteCategory(admin.authz, category.id),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      deleteCategory(instructor.authz, category.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await prisma.course.update({
      where: { id: course.id },
      data: { categoryId: null },
    });
    await deleteCategory(admin.authz, category.id);
    expect(
      await prisma.category.findUnique({ where: { id: category.id } }),
    ).toBeNull();
  });
});
