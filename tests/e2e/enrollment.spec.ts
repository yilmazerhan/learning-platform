import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { login, readSeededPassword } from "./support/demo-accounts";

let password: string;
test.beforeAll(() => {
  password = readSeededPassword();
});

function seedCourse(title: string): string {
  const out = execFileSync(
    "npx",
    [
      "dotenv",
      "-e",
      ".env",
      "--",
      "tsx",
      "tests/e2e/support/seed-published-course.ts",
      title,
    ],
    { encoding: "utf8", timeout: 120_000 },
  );
  return out.match(/COURSE_ID=([0-9a-f-]+)/)?.[1] ?? "";
}

const uniq = () => `zq${Date.now().toString(36)}`;

async function csrf(page: Page) {
  return (
    (await page.context().cookies()).find((c) => c.name === "ca_csrf")?.value ??
    ""
  );
}

test("a participant finds a course with Turkish-less typing, joins it, and sees it at home", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const u = uniq();
  seedCourse(`İş Güvenliği ${u}`);
  await login(page, "john.doe@example.local", password);
  await page.getByRole("link", { name: "Katalog" }).click();

  await page.getByLabel("Kurs ara").fill(`is guvenligi ${u}`);
  const card = page.getByRole("link", { name: `İş Güvenliği ${u}` });
  await expect(card).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await card.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    `İş Güvenliği ${u}`,
  );
  await expect(page.getByText("Kuralları bilir")).toBeVisible();
  await page.getByRole("button", { name: "Kursa kaydol" }).click();
  await expect(page.getByText("Kayıtlısınız")).toBeVisible();

  await page.getByRole("link", { name: "Ana sayfa" }).click();
  const inProgress = page.getByRole("region", { name: "Devam eden kurslar" });
  await expect(inProgress.getByText(`İş Güvenliği ${u}`)).toBeVisible();
});

test("an admin assigns a course with a due date; the person sees it; cancelling removes it", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const u = uniq();
  seedCourse(`Atama kursu ${u}`);
  const admin = await (await browser.newContext()).newPage();
  await login(admin, "admin@example.local", password);
  await admin.getByRole("link", { name: "Atamalar" }).click();
  await expect(admin.getByRole("heading", { level: 1 })).toHaveText("Atamalar");

  await admin.getByRole("button", { name: "Yeni atama" }).click();
  const dialog = admin.getByRole("dialog");
  await dialog
    .getByLabel("Kurs", { exact: true })
    .selectOption({ label: `Atama kursu ${u}` });
  await dialog.getByLabel("Kişi veya grup ara").fill("john");
  await dialog.getByRole("button", { name: /John Doe/ }).click();
  const due = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  await dialog.getByLabel(/Son tarih/).fill(due);
  expect((await new AxeBuilder({ page: admin }).analyze()).violations).toEqual(
    [],
  );
  await dialog.getByRole("button", { name: "Ata" }).click();
  await expect(dialog.getByText("kişiye atandı")).toBeVisible();
  await dialog.getByRole("button", { name: "Kapat" }).first().click();
  await expect(
    admin.getByRole("row", { name: new RegExp(`John Doe.*Atama kursu ${u}`) }),
  ).toBeVisible();

  const john = await (await browser.newContext()).newPage();
  await login(john, "john.doe@example.local", password);
  const assigned = john.getByRole("region", { name: "Bana atanan eğitimler" });
  await expect(assigned.getByText(`Atama kursu ${u}`)).toBeVisible();
  await expect(assigned.getByText(/Son tarih:/).first()).toBeVisible();
  await expect(john.getByRole("link", { name: "Bildirimler" })).toBeVisible();

  // Assigning again is refused politely.
  await admin.getByRole("button", { name: "Yeni atama" }).click();
  const again = admin.getByRole("dialog");
  await again
    .getByLabel("Kurs", { exact: true })
    .selectOption({ label: `Atama kursu ${u}` });
  await again.getByLabel("Kişi veya grup ara").fill("john");
  await again.getByRole("button", { name: /John Doe/ }).click();
  await again.getByRole("button", { name: "Ata" }).click();
  await expect(again.getByText("zaten kayıtlı")).toBeVisible();
  await again.getByRole("button", { name: "Kapat" }).first().click();

  await admin
    .getByRole("button", {
      name: new RegExp(`John Doe için Atama kursu ${u} atamasını iptal et`),
    })
    .click();
  await admin
    .getByRole("dialog")
    .getByRole("button", { name: "İptal et" })
    .click();
  await expect(
    admin.getByRole("row", {
      name: new RegExp(`John Doe.*Atama kursu ${u}.*İptal edildi`),
    }),
  ).toBeVisible();

  await john.reload();
  await expect(
    john
      .getByRole("region", { name: "Bana atanan eğitimler" })
      .getByText(`Atama kursu ${u}`),
  ).toHaveCount(0);
});

test("a participant cannot reach assignment screens or the assignment API", async ({
  page,
}) => {
  await login(page, "john.doe@example.local", password);
  await expect(page.getByRole("link", { name: "Atamalar" })).toHaveCount(0);
  await page.goto("/assignments");
  await expect(page.getByText("404")).toBeVisible();
  expect((await page.request.get("/api/v1/assignments")).status()).toBe(403);
  const forged = await page.request.post("/api/v1/assignments", {
    headers: { "x-csrf-token": await csrf(page) },
    data: {
      courseId: "00000000-0000-4000-8000-000000000000",
      userIds: ["00000000-0000-4000-8000-000000000001"],
    },
  });
  expect(forged.status()).toBe(403);
  expect((await page.request.get("/api/v1/catalog/not-a-uuid")).status()).toBe(
    404,
  );
});
