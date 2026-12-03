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
    await page
      .getByLabel("E-posta veya kullanıcı adı")
      .fill("admin@example.local");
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

test.describe("directory and login methods page", () => {
  test("an admin sees the three login methods, local is on, and the sync tab explains the preview", async ({
    page,
  }) => {
    await login(page, "admin@example.local", password);
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Dizin ve giriş" }).click();
    await expect(page.getByLabel("Yerel hesap")).toBeChecked();
    await expect(page.getByLabel("LDAP ile giriş")).toBeVisible();
    await expect(page.getByLabel("Entra ID (SAML)")).toBeVisible();
    await page.getByRole("tab", { name: "Senkronizasyon" }).click();
    await expect(
      page.getByRole("button", { name: "Önizle (kuru çalıştırma)" }),
    ).toBeVisible();
  });

  test("the last usable login method cannot be switched off", async ({
    page,
  }) => {
    await login(page, "admin@example.local", password);
    const csrf = (await page.context().cookies()).find(
      (c) => c.name === "ca_csrf",
    )?.value;
    const methods = await page.request.get("/api/v1/admin/auth-methods");
    const state = (await methods.json()).data;
    test.skip(
      state.ldap.available || state.saml.available,
      "Another method is usable here; the guard only applies when local is the last one.",
    );
    const response = await page.request.put("/api/v1/admin/auth-methods", {
      headers: { "x-csrf-token": csrf ?? "" },
      data: { method: "LOCAL", enabled: false },
    });
    expect(response.status()).toBe(409);
    expect((await response.json()).error.code).toBe("LAST_AUTH_METHOD");
  });

  test("a participant cannot read or change directory settings", async ({
    page,
  }) => {
    await login(page, "john.doe@example.local", password);
    expect(
      (await page.request.get("/api/v1/admin/directory/connection")).status(),
    ).toBe(403);
    expect(
      (await page.request.get("/api/v1/admin/auth-methods")).status(),
    ).toBe(403);
  });

  test("the directory page has no accessibility violations", async ({
    page,
  }) => {
    await login(page, "admin@example.local", password);
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Dizin ve giriş" }).click();
    await page.getByRole("tab", { name: "Dizin bağlantısı" }).click();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
});

test.describe("favicon", () => {
  // A 1 x 1 pixel PNG.
  const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );

  test("an admin uploads one, the page links it, and removes it again", async ({
    page,
  }) => {
    await login(page, "admin@example.local", password);
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Ayarlar" }).click();
    await page.getByRole("tab", { name: "Logo" }).click();

    await page.getByLabel("Favicon dosyası seç").setInputFiles({
      name: "icon.png",
      mimeType: "image/png",
      buffer: pixel,
    });
    await expect(
      page.locator('[data-slot="toast-title"]', {
        hasText: "Favicon güncellendi.",
      }),
    ).toBeVisible();

    // The document now links the uploaded icon (with its version), not the default.
    const link = page.locator('head link[rel="icon"]').first();
    await expect(link).toHaveAttribute(
      "href",
      /\/favicon\.ico\?v=[0-9a-f]{12}/,
    );
    const response = await page.request.get(
      (await link.getAttribute("href")) ?? "/favicon.ico",
    );
    expect(response.headers()["content-type"]).toBe("image/png");

    await page.getByRole("button", { name: "Favicon'u kaldır" }).click();
    await expect(
      page.locator('[data-slot="toast-title"]', {
        hasText: "Favicon kaldırıldı.",
      }),
    ).toBeVisible();
    await expect(page.getByText(/Favicon yüklenmedi/)).toBeVisible();
  });

  test("a participant cannot change it", async ({ page }) => {
    await login(page, "john.doe@example.local", password);
    const response = await page.request.put("/api/v1/admin/branding/favicon");
    expect([401, 403]).toContain(response.status());
  });
});
