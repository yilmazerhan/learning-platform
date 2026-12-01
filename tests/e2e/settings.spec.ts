import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { login, readSeededPassword } from "./support/demo-accounts";

let password: string;
test.beforeAll(() => {
  password = readSeededPassword();
});

test.describe("login", () => {
  test("shows the platform name and rejects a wrong password", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.getByLabel("E-posta").fill("admin@example.local");
    await page.getByLabel("Parola").fill("wrong-password");
    await page.getByRole("button", { name: "Giriş yap" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
  });

  test("has no accessibility violations", async ({ page }) => {
    await page.goto("/login");
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
});

test.describe("settings page", () => {
  test("an admin can rename the platform and the header follows", async ({
    page,
  }) => {
    await login(page, "admin@example.local", password);
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Ayarlar" }).click();
    const name = `Akademi ${Date.now()}`;
    await page.getByLabel("Ad", { exact: true }).fill(name);
    await page.getByRole("button", { name: "Kaydet" }).click();
    await expect(
      page.locator('[data-slot="toast-title"]', {
        hasText: "Platform adı kaydedildi.",
      }),
    ).toBeVisible();
    // With a logo set the header shows the image (alt = name), otherwise the text.
    const header = page.locator("header");
    await expect(
      header.getByText(name).or(header.getByAltText(name)).first(),
    ).toBeVisible();
  });

  test("the four tabs are present and the email tab explains a failing test send", async ({
    page,
  }) => {
    await login(page, "admin@example.local", password);
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Ayarlar" }).click();
    for (const tab of ["Genel", "Logo", "SSL sertifikası", "E-posta"]) {
      await expect(
        page.getByRole("tab", { name: tab, exact: true }),
      ).toBeVisible();
    }
    await page.getByRole("tab", { name: "E-posta", exact: true }).click();
    await page.locator("#smtp-host").fill("127.0.0.1");
    await page.locator("#smtp-port").fill("1");
    await page.locator("#smtp-test-to").fill("test@example.local");
    await page.getByRole("button", { name: "Gönder" }).click();
    await expect(page.getByRole("status")).toContainText("bağlanılamadı");
  });

  test("a participant cannot see Administration at all", async ({ page }) => {
    await login(page, "john.doe@example.local", password);
    await expect(page.getByRole("link", { name: "Yönetim" })).toHaveCount(0);
    // Next streams the not-found UI under a 200 status when the route has a
    // loading state, so assert on what the visitor sees: no admin content.
    await page.goto("/admin");
    await expect(page.getByText("404")).toBeVisible();
    await expect(page.getByRole("tab", { name: "Ayarlar" })).toHaveCount(0);
    const api = await page.request.get("/api/v1/admin/branding");
    expect(api.status()).toBe(403);
  });

  test("settings page has no accessibility violations", async ({ page }) => {
    await login(page, "admin@example.local", password);
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Ayarlar" }).click();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
});
