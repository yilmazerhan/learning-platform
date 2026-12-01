import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { login, readSeededPassword } from "./support/demo-accounts";

let password: string;
let clip: string;
test.beforeAll(() => {
  password = readSeededPassword();
  clip = path.join(mkdtempSync(path.join(tmpdir(), "e2e-video-")), "ders.mp4");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=15:duration=2",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=2",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    clip,
  ]);
});

test("an instructor uploads a lesson video, sees it queued, and removes it", async ({
  page,
}) => {
  await login(page, "jane.manager@example.local", password);
  await page.goto("/courses");
  await page
    .getByRole("button", { name: /Yeni kurs|İlk kursu oluştur/ })
    .first()
    .click();
  await page.getByLabel("Kurs adı").fill(`Video ${Date.now()}`);
  await page.getByRole("button", { name: "Oluştur" }).click();
  await page.waitForURL(/\/courses\/[0-9a-f-]+\/edit/);

  await page.getByLabel("Yeni bölüm başlığı").fill("Giriş");
  await page.getByRole("button", { name: "Bölüm ekle" }).click();
  const section = page.getByRole("region", { name: "Bölüm: Giriş" });
  await section.getByLabel("Giriş bölümüne yeni ders başlığı").fill("Tanıtım");
  await section.getByRole("button", { name: "Ders ekle" }).click();
  await expect(section.getByText("Video eklenmedi")).toBeVisible();

  await section.getByLabel("Tanıtım için video dosyası").setInputFiles(clip);
  await expect(section.getByText("Sırada bekliyor…")).toBeVisible({
    timeout: 20_000,
  });

  await page.reload();
  await expect(page.getByText("Sırada bekliyor…")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.getByRole("button", { name: "Tanıtım videosunu kaldır" }).click();
  await expect(page.getByText("Video eklenmedi")).toBeVisible();
});

test("a text file renamed .mp4 is refused with a readable message", async ({
  page,
}) => {
  await login(page, "jane.manager@example.local", password);
  await page.goto("/courses");
  await page
    .getByRole("button", { name: /Yeni kurs|İlk kursu oluştur/ })
    .first()
    .click();
  await page.getByLabel("Kurs adı").fill(`Sahte ${Date.now()}`);
  await page.getByRole("button", { name: "Oluştur" }).click();
  await page.waitForURL(/\/courses\/[0-9a-f-]+\/edit/);
  await page.getByLabel("Yeni bölüm başlığı").fill("B");
  await page.getByRole("button", { name: "Bölüm ekle" }).click();
  const section = page.getByRole("region", { name: "Bölüm: B" });
  await section.getByLabel("B bölümüne yeni ders başlığı").fill("D");
  await section.getByRole("button", { name: "Ders ekle" }).click();

  await section.getByLabel("D için video dosyası").setInputFiles({
    name: "sahte.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("bu bir video degil"),
  });
  await expect(section.getByRole("alert")).toBeVisible({ timeout: 20_000 });
  await expect(section.getByText("Video eklenmedi")).toBeVisible();
});
