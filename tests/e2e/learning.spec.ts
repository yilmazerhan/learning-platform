import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { login, readSeededPassword } from "./support/demo-accounts";

let password: string;
test.beforeAll(() => {
  password = readSeededPassword();
});

function seedPlayableCourse(title: string): string {
  const out = execFileSync(
    "npx",
    [
      "dotenv",
      "-e",
      ".env",
      "--",
      "tsx",
      "tests/e2e/support/seed-playable-course.ts",
      title,
    ],
    { encoding: "utf8", timeout: 180_000 },
  );
  return out.match(/COURSE_ID=([0-9a-f-]+)/)?.[1] ?? "";
}

test("a participant watches a lesson to the end: progress is kept, the quiz gate opens, forged reports do not count", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const title = `Oynatılan kurs ${Date.now()}`;
  const courseId = seedPlayableCourse(title);

  await login(page, "john.doe@example.local", password);
  await page.goto(`/catalog/${courseId}`);
  await page.getByRole("button", { name: "Kursa kaydol" }).click();
  await page.getByRole("link", { name: "Öğrenmeye devam et" }).click();
  await page.waitForURL(new RegExp(`/learn/${courseId}`));

  const curriculum = page.getByRole("navigation", { name: "Müfredat" });
  await expect(curriculum.getByText("Sınav kilitli")).toBeVisible();
  const player = page.getByRole("group", { name: "Tek ders video oynatıcı" });
  await expect(player).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Play at the fastest speed to the end.
  await player.getByLabel("Oynatma hızı").selectOption("2");
  await player.getByRole("button", { name: "Oynat" }).click();
  await expect(curriculum.getByLabel("Tamamlandı")).toBeVisible({
    timeout: 60_000,
  });
  await expect(curriculum.getByText("Sınav açık")).toBeVisible();
  await expect(page.getByText("%100 tamamlandı")).toBeVisible();

  // The player says the video is over and offers the section quiz (the only lesson of its section).
  const ended = page.getByRole("region", { name: "Ders videosu bitti." });
  await expect(ended).toBeVisible();
  await expect(ended.getByText("Bölüm sonu testi açıldı.")).toBeVisible();
  await expect(
    ended.getByRole("button", { name: "Bölüm testini başlat" }),
  ).toBeEnabled();

  // The server kept it: a reload shows the same.
  await page.reload();
  await expect(
    page.getByRole("navigation", { name: "Müfredat" }).getByLabel("Tamamlandı"),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Müfredat" }).getByText("Sınav açık"),
  ).toBeVisible();

  // Forgery: another participant claims the whole video the instant they open it.
  const other = await (await browser.newContext()).newPage();
  await login(other, "admin@example.local", password);
  const csrf =
    (await other.context().cookies()).find((c) => c.name === "ca_csrf")
      ?.value ?? "";
  await other.request.post(`/api/v1/courses/${courseId}/enroll`, {
    headers: { "x-csrf-token": csrf },
  });
  const lessonId = (
    await (
      await other.request.get(`/api/v1/courses/${courseId}/learning`)
    ).json()
  ).data.sections[0].lessons[0].id;
  const forged = await other.request.post(
    `/api/v1/lessons/${lessonId}/progress`,
    {
      headers: { "x-csrf-token": csrf },
      data: { intervals: [{ start: 0, end: 20 }] },
    },
  );
  expect(forged.status()).toBe(200);
  const verdict = (await forged.json()).data;
  expect(verdict.completed).toBe(false);
  expect(verdict.coveredSec).toBeLessThan(10);

  // The body cannot name a user or a score.
  for (const extra of [
    { userId: "00000000-0000-4000-8000-000000000001" },
    { score: 100 },
    { completed: true },
  ]) {
    const res = await other.request.post(
      `/api/v1/lessons/${lessonId}/progress`,
      {
        headers: { "x-csrf-token": csrf },
        data: { intervals: [], ...extra },
      },
    );
    expect(res.status()).toBe(422);
  }

  // And a person who is not enrolled gets nothing.
  const stranger = await (await browser.newContext()).newPage();
  await login(stranger, "jane.manager@example.local", password);
  await stranger.goto(`/learn/${courseId}`);
  await expect(stranger.getByText("404")).toBeVisible();
});
