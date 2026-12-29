import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { login, readSeededPassword } from "./support/demo-accounts";

let password: string;
test.beforeAll(() => {
  password = readSeededPassword();
});

test("a new notice version must be acknowledged before the platform is used; people can download their own data", async ({
  browser,
}) => {
  const admin = await (await browser.newContext()).newPage();
  await login(admin, "admin@example.local", password);
  const csrf =
    (await admin.context().cookies()).find((c) => c.name === "ca_csrf")
      ?.value ?? "";
  const current = (
    await (await admin.request.get("/api/v1/admin/privacy-notice")).json()
  ).data;
  const put = await admin.request.put("/api/v1/admin/privacy-notice", {
    headers: { "x-csrf-token": csrf },
    data: { text: `${current.text}`.slice(0, 4000), newVersion: true },
  });
  expect(put.status()).toBe(200);

  const john = await (await browser.newContext()).newPage();
  await john.goto("/login");
  await john
    .getByLabel("E-posta veya kullanıcı adı")
    .fill("john.doe@example.local");
  await john.getByLabel("Parola").fill(password);
  await john.getByRole("button", { name: "Giriş yap" }).click();
  await john.waitForURL(/\/consent$/);
  await expect(john.getByRole("heading", { level: 1 })).toContainText(
    "aydınlatma",
  );
  // No way around it: other pages send the person back.
  await john.goto("/catalog");
  await john.waitForURL(/\/consent$/);
  expect((await new AxeBuilder({ page: john }).analyze()).violations).toEqual(
    [],
  );

  await john.getByRole("button", { name: "Okudum, anladım" }).click();
  await john.waitForURL("/dashboard");
  await john.goto("/catalog");
  await expect(john.getByRole("heading", { level: 1 })).toHaveText("Katalog");

  const mine = await john.request.get("/api/v1/me/export");
  expect(mine.headers()["content-disposition"]).toContain("verilerim.json");
  const data = await mine.json();
  expect(data.profile.email).toBe("john.doe@example.local");
  expect(JSON.stringify(data)).not.toContain("admin@example.local");

  // Admins edit the notice in Settings; a participant cannot.
  expect(
    (await john.request.get("/api/v1/admin/privacy-notice")).status(),
  ).toBe(403);
});
