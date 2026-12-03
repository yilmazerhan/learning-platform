import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { login, readSeededPassword } from "./support/demo-accounts";

let password: string;
test.beforeAll(() => {
  password = readSeededPassword();
});

test("an admin browses reports and exports CSV and JSON", async ({ page }) => {
  await login(page, "admin@example.local", password);
  await page.getByRole("link", { name: "Raporlar" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Raporlar");
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByLabel("Özet")).toBeVisible();

  await page.getByRole("tab", { name: "Kurs" }).click();
  await expect(
    page.getByRole("columnheader", { name: "Sınavı geçen" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Atamalar" }).click();
  await expect(
    page.getByRole("columnheader", { name: "Son tarih" }),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  const csv = await page.request.get("/api/v1/reports/progress?format=csv");
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect((await csv.text()).split("\r\n")[0]).toContain("Kişi");
  const json = await (
    await page.request.get("/api/v1/reports/certificates?format=json")
  ).json();
  expect(json.data.type).toBe("certificates");
  expect((await page.request.get("/api/v1/reports/nonsense")).status()).toBe(
    404,
  );
  expect(
    (await page.request.get("/api/v1/reports/progress?format=xml")).status(),
  ).toBe(422);
});

test("an instructor cannot report on a course that is not theirs; a participant cannot report at all", async ({
  browser,
}) => {
  const jane = await (await browser.newContext()).newPage();
  await login(jane, "jane.manager@example.local", password);
  await jane.goto("/reports");
  await expect(jane.getByRole("heading", { level: 1 })).toHaveText("Raporlar");
  const foreign = "00000000-0000-4000-8000-000000000042";
  for (const type of [
    "progress",
    "activity",
    "course",
    "assignments",
    "certificates",
  ]) {
    expect(
      (
        await jane.request.get(`/api/v1/reports/${type}?courseId=${foreign}`)
      ).status(),
      type,
    ).toBe(403);
  }

  const john = await (await browser.newContext()).newPage();
  await login(john, "john.doe@example.local", password);
  await expect(john.getByRole("link", { name: "Raporlar" })).toHaveCount(0);
  await john.goto("/reports");
  await expect(john.getByText("404")).toBeVisible();
  expect((await john.request.get("/api/v1/reports/progress")).status()).toBe(
    403,
  );
});
