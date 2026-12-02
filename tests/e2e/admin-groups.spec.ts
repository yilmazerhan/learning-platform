import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { login, readSeededPassword } from "./support/demo-accounts";

let password: string;
const createdGroupNames: string[] = [];
test.beforeAll(() => {
  password = readSeededPassword();
});

/** The test creates a real group in the shared dev database; take it out again. */
test.afterAll(async () => {
  if (createdGroupNames.length === 0 || !process.env.DATABASE_URL) return;
  const client = new Client({
    connectionString: process.env.DATABASE_URL.replace(/\?.*$/, ""),
  });
  await client.connect();
  try {
    await client.query('DELETE FROM "Group" WHERE "name" = ANY($1)', [
      createdGroupNames,
    ]);
  } finally {
    await client.end();
  }
});

test("a group's roles can be copied onto its members, and members and groups can be searched", async ({
  page,
}) => {
  await login(page, "admin@example.local", password);
  await page.goto("/admin");

  // --- a new local group with one member --------------------------------
  await page.getByRole("tab", { name: "Gruplar" }).click();
  const name = `Ekip ${Date.now()}`;
  createdGroupNames.push(name);
  await page.getByRole("button", { name: "Yeni grup" }).click();
  await page.getByLabel("Anahtar").fill(`ekip-${Date.now()}`);
  await page.getByLabel("Ad", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Grup oluştur" }).click();
  await expect(
    page.locator('[data-slot="toast-title"]', { hasText: "Grup oluşturuldu." }),
  ).toBeVisible();

  // The group table has a search box.
  await page.getByRole("searchbox", { name: "Tabloda ara" }).fill("ekip");
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: /^Üyeler/ }).click();

  await page.getByPlaceholder("Eklemek için kullanıcı arayın…").fill("john");
  await page.getByRole("button", { name: "Ara", exact: true }).click();
  await page
    .getByRole("button", { name: /john\.doe@example\.local/ })
    .first()
    .click();
  await expect(
    page.locator('[data-slot="toast-title"]', { hasText: "Üye eklendi." }),
  ).toBeVisible();

  // The member list has its own search.
  const memberSearch = page.getByRole("searchbox", { name: "Üyelerde ara" });
  await memberSearch.fill("zzzz-yok");
  await expect(page.getByText("“zzzz-yok” ile eşleşen üye yok.")).toBeVisible();
  await memberSearch.fill("JOHN");
  await expect(page.getByText("john.doe@example.local")).toBeVisible();
  await page.getByRole("button", { name: "Kapat" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // --- grant a role; the dialog asks whether to apply it ----------------
  await row.getByRole("button", { name: "Rol ver" }).click();
  await page.getByLabel("Eğitmen").check();
  await page.getByRole("button", { name: "Kaydet" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Roller üyelere uygulansın mı?",
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Grupta 1 üye var/)).toBeVisible();
  await dialog
    .getByRole("radio", { name: "Hayır, yalnızca rolü olmayanlara uygula" })
    .check();
  await dialog.getByRole("button", { name: "Uygula", exact: true }).click();
  // John already has a role of his own, so nothing changes for him.
  await expect(
    page.locator('[data-slot="toast-title"]', {
      hasText: "0 kullanıcının rolü güncellendi, 1 değişmedi.",
    }),
  ).toBeVisible();

  // --- the users table shows the groups and finds users by group --------
  await page.getByRole("tab", { name: "Kullanıcılar" }).click();
  await page.getByRole("searchbox", { name: "Kullanıcı ara" }).fill(name);
  const john = page.getByRole("row", { name: /john\.doe@example\.local/ });
  await expect(john).toBeVisible();
  // At most three group names are shown; the rest sit behind a "+N" with a tooltip.
  await expect(
    john.getByText(name).or(john.getByTitle(new RegExp(name))),
  ).toBeVisible();
});
