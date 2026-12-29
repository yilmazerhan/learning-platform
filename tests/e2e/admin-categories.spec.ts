import { expect, test } from "@playwright/test";
import { login, readSeededPassword } from "./support/demo-accounts";

let password: string;
test.beforeAll(() => {
  password = readSeededPassword();
});

test("an admin adds, finds, renames and deletes a category", async ({
  page,
}) => {
  await login(page, "admin@example.local", password);
  await page.goto("/admin");
  await page.getByRole("tab", { name: "Kategoriler" }).click();

  const name = `Test Kategori ${Date.now()}`;
  await page.getByRole("button", { name: "Yeni kategori" }).click();
  await page.getByLabel("Ad", { exact: true }).fill(name);
  await page.getByLabel("Sıra", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Kategori oluştur" }).click();
  await expect(
    page.locator('[data-slot="toast-title"]', {
      hasText: "Kategori oluşturuldu.",
    }),
  ).toBeVisible();

  // Search finds it, with Turkish letters folded.
  await page
    .getByRole("searchbox", { name: "Tabloda ara" })
    .fill("test kategori");
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toBeVisible();

  // Rename.
  await row.getByRole("button", { name: "Düzenle" }).click();
  const renamed = `${name} Yeni`;
  await page.getByLabel("Ad", { exact: true }).fill(renamed);
  await page.getByRole("button", { name: "Kaydet" }).click();
  await expect(
    page.locator('[data-slot="toast-title"]', {
      hasText: "Kategori güncellendi.",
    }),
  ).toBeVisible();
  const renamedRow = page.getByRole("row", { name: new RegExp(renamed) });
  await expect(renamedRow).toBeVisible();

  // Delete (an empty category goes without trouble).
  await renamedRow.getByRole("button", { name: "Sil" }).click();
  await page
    .getByRole("dialog", { name: "Kategori silinsin mi?" })
    .getByRole("button", { name: "Sil" })
    .click();
  await expect(
    page.locator('[data-slot="toast-title"]', { hasText: "Kategori silindi." }),
  ).toBeVisible();
  await expect(renamedRow).toHaveCount(0);
});
