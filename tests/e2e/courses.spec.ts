import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { login, readSeededPassword } from "./support/demo-accounts";

let password: string;
test.beforeAll(() => {
  password = readSeededPassword();
});

async function newCourse(page: Page, title: string) {
  await page.goto("/courses");
  await page
    .getByRole("button", { name: /Yeni kurs|İlk kursu oluştur/ })
    .first()
    .click();
  await page.getByLabel("Kurs adı").fill(title);
  await page.getByRole("button", { name: "Oluştur" }).click();
  await page.waitForURL(/\/courses\/[0-9a-f-]+\/edit/);
}

async function addSection(page: Page, title: string) {
  await page.getByLabel("Yeni bölüm başlığı").fill(title);
  await page.getByRole("button", { name: "Bölüm ekle" }).click();
  await expect(
    page.getByRole("region", { name: `Bölüm: ${title}` }),
  ).toBeVisible();
}

test("an instructor builds a course: sections, lessons, reorder, details, preview", async ({
  page,
}) => {
  await login(page, "jane.manager@example.local", password);
  const title = `E2E Kurs ${Date.now()}`;
  await newCourse(page, title);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);

  await addSection(page, "Giriş");
  await addSection(page, "Uygulama");

  const firstSection = page.getByRole("region", { name: "Bölüm: Giriş" });
  await firstSection
    .getByLabel("Giriş bölümüne yeni ders başlığı")
    .fill("Hoş geldiniz");
  await firstSection.getByRole("button", { name: "Ders ekle" }).click();
  await expect(
    firstSection.getByLabel("Ders başlığı", { exact: true }),
  ).toHaveValue("Hoş geldiniz");
  await firstSection
    .getByLabel("Giriş bölümüne yeni ders başlığı")
    .fill("Kurulum");
  await firstSection.getByRole("button", { name: "Ders ekle" }).click();
  await expect(
    firstSection.getByLabel("Ders başlığı", { exact: true }),
  ).toHaveCount(2);

  // Reorder with the accessible buttons: move the second lesson up.
  await firstSection
    .getByRole("button", { name: "Kurulum dersini yukarı taşı" })
    .click();
  await expect(
    firstSection.getByLabel("Ders başlığı", { exact: true }).first(),
  ).toHaveValue("Kurulum");

  // Move a lesson to another section with the select.
  await firstSection
    .getByRole("combobox", { name: "Kurulum dersinin bölümü" })
    .click();
  // Wait for the server to confirm the move before reloading; the UI updates optimistically.
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("/outline") && r.status() === 200,
    ),
    page.getByRole("option", { name: "Uygulama" }).click(),
  ]);
  const secondSection = page.getByRole("region", { name: "Bölüm: Uygulama" });
  await expect(
    secondSection.getByLabel("Ders başlığı", { exact: true }),
  ).toHaveValue("Kurulum");
  await expect(
    firstSection.getByLabel("Ders başlığı", { exact: true }),
  ).toHaveCount(1);

  // Reload: the order is what the server stored.
  await page.reload();
  await expect(
    page
      .getByRole("region", { name: "Bölüm: Uygulama" })
      .getByLabel("Ders başlığı", { exact: true }),
  ).toHaveValue("Kurulum");

  // Details.
  await page.getByLabel("Açıklama").fill("Kurumsal bilgi güvenliği temelleri.");
  await page
    .getByLabel(/Kazanımlar/)
    .fill("Parola politikasını bilir\nOltalamayı tanır");
  await page.getByLabel(/Geçme yüzdesi/).fill("75");
  await page.getByRole("button", { name: "Kaydet" }).click();
  await expect(
    page.locator('[data-slot="toast-title"]', {
      hasText: "Kurs bilgileri kaydedildi.",
    }),
  ).toBeVisible();

  // Preview shows what a participant will see.
  await page.getByRole("link", { name: /Katılımcı gözüyle önizle/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  await expect(page.getByText("Oltalamayı tanır")).toBeVisible();
  await expect(page.getByText("Bölüm 2: Uygulama")).toBeVisible();
  await expect(page.getByText("Geçme yüzdesi: %75")).toBeVisible();
});

test("sections can be reordered from the keyboard", async ({ page }) => {
  await login(page, "jane.manager@example.local", password);
  await newCourse(page, `Klavye ${Date.now()}`);
  await addSection(page, "Birinci");
  await addSection(page, "İkinci");

  const handle = page.getByRole("button", { name: "Birinci bölümünü sürükle" });
  await handle.focus();
  await page.keyboard.press("Space");
  // Wait for the drag to actually start before moving; dnd-kit activates asynchronously.
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(150);
  await page.keyboard.press("Space");

  await expect(
    page.getByLabel("Bölüm başlığı", { exact: true }).first(),
  ).toHaveValue("İkinci");
});

test("the builder has no accessibility violations", async ({ page }) => {
  await login(page, "jane.manager@example.local", password);
  await newCourse(page, `A11y ${Date.now()}`);
  await addSection(page, "Bölüm");
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test("a participant has no course builder, and cannot read or create courses through the API", async ({
  page,
}) => {
  await login(page, "john.doe@example.local", password);
  await expect(page.getByRole("link", { name: "Kurslarım" })).toHaveCount(0);
  await page.goto("/courses");
  await expect(page.getByText("404")).toBeVisible();
  expect((await page.request.get("/api/v1/courses")).status()).toBe(403);
  const csrf =
    (await page.context().cookies()).find((c) => c.name === "ca_csrf")?.value ??
    "";
  const created = await page.request.post("/api/v1/courses", {
    headers: { "x-csrf-token": csrf },
    data: { title: "Hack" },
  });
  expect(created.status()).toBe(403);
});

test("an instructor cannot open or change another instructor's course; an admin can", async ({
  browser,
}) => {
  const owner = await (await browser.newContext()).newPage();
  await login(owner, "jane.manager@example.local", password);
  await newCourse(owner, `Gizli ${Date.now()}`);
  const courseUrl = owner.url();
  const id = courseUrl.match(/courses\/([0-9a-f-]+)\/edit/)?.[1] ?? "";

  const admin = await (await browser.newContext()).newPage();
  await login(admin, "admin@example.local", password);
  const adminView = await admin.request.get(`/api/v1/courses/${id}`);
  expect(adminView.status()).toBe(200);
  await admin.goto(courseUrl);
  await expect(admin.getByRole("heading", { level: 1 })).toContainText("Gizli");

  // A different, non-admin instructor: promote john temporarily through the API as admin.
  const csrf =
    (await admin.context().cookies()).find((c) => c.name === "ca_csrf")
      ?.value ?? "";
  const users = await (
    await admin.request.get("/api/v1/users?q=john&pageSize=5")
  ).json();
  const john = users.data.find(
    (u: { email: string }) => u.email === "john.doe@example.local",
  );
  const roles = await (await admin.request.get("/api/v1/admin/roles")).json();
  void roles;
  await admin.request.post(`/api/v1/users/${john.id}/roles`, {
    headers: { "x-csrf-token": csrf },
    data: { roleKey: "INSTRUCTOR" },
  });
  try {
    const other = await (await browser.newContext()).newPage();
    await login(other, "john.doe@example.local", password);
    expect((await other.request.get(`/api/v1/courses/${id}`)).status()).toBe(
      403,
    );
    const csrf2 =
      (await other.context().cookies()).find((c) => c.name === "ca_csrf")
        ?.value ?? "";
    const edit = await other.request.patch(`/api/v1/courses/${id}/version`, {
      headers: { "x-csrf-token": csrf2 },
      data: { title: "Ele geçirildi" },
    });
    expect(edit.status()).toBe(403);
    await other.goto(courseUrl);
    await expect(other.getByText("404")).toBeVisible();
  } finally {
    await admin.request.delete(`/api/v1/users/${john.id}/roles/INSTRUCTOR`, {
      headers: { "x-csrf-token": csrf },
    });
  }
});

test("the course list has Edit and Delete buttons on every row", async ({
  page,
}) => {
  await login(page, "jane.manager@example.local", password);
  const title = `E2E Satır ${Date.now()}`;
  await newCourse(page, title);
  await page.goto("/courses");

  const row = page.getByRole("row", { name: new RegExp(title) });
  await row.getByRole("link", { name: `${title} kursunu düzenle` }).click();
  await page.waitForURL(/\/courses\/[0-9a-f-]+\/edit/);

  await page.goto("/courses");
  await row.getByRole("button", { name: `${title} kursunu sil` }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(title);
  await dialog.getByRole("button", { name: "Sil" }).click();
  await expect(row).toHaveCount(0);
});
