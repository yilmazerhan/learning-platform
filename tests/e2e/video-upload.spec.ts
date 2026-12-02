import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { login, readSeededPassword } from "./support/demo-accounts";

let password: string;
let clip: string;
let bigClip: string;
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
  // ~20 MB of noisy video: more than two upload chunks (8 MB each).
  bigClip = path.join(path.dirname(clip), "uzun-ders.mp4");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=1280x720:rate=25:duration=12",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=12",
    "-vf",
    "noise=alls=80:allf=t",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-b:v",
    "14M",
    "-minrate",
    "14M",
    "-maxrate",
    "14M",
    "-bufsize",
    "28M",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    bigClip,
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

test("a prepared video plays in the preview, with speed ceiling, quality choice, watermark and no download", async ({
  page,
  browser,
}) => {
  const hd = path.join(path.dirname(clip), "hd.mp4");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=1280x720:rate=15:duration=4",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=4",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    hd,
  ]);

  await login(page, "jane.manager@example.local", password);
  await page.goto("/courses");
  await page
    .getByRole("button", { name: /Yeni kurs|İlk kursu oluştur/ })
    .first()
    .click();
  await page.getByLabel("Kurs adı").fill(`Oynat ${Date.now()}`);
  await page.getByRole("button", { name: "Oluştur" }).click();
  await page.waitForURL(/\/courses\/[0-9a-f-]+\/edit/);
  const courseUrl = page.url();
  await page.getByLabel("Yeni bölüm başlığı").fill("B");
  await page.getByRole("button", { name: "Bölüm ekle" }).click();
  const section = page.getByRole("region", { name: "Bölüm: B" });
  await section
    .getByLabel("B bölümüne yeni ders başlığı")
    .fill("Oynatılan ders");
  await section.getByRole("button", { name: "Ders ekle" }).click();
  await section
    .getByLabel("Oynatılan ders için video dosyası")
    .setInputFiles(hd);
  await expect(section.getByText("Sırada bekliyor…")).toBeVisible({
    timeout: 20_000,
  });

  execFileSync(
    "npx",
    [
      "dotenv",
      "-e",
      ".env",
      "--",
      "tsx",
      "tests/e2e/support/transcode-pending.ts",
    ],
    {
      stdio: "inherit",
      timeout: 120_000,
    },
  );

  // Subtitle upload from the builder.
  await page.reload();
  await page.getByText("Altyazılar").click();
  await page.getByLabel("Oynatılan ders için WebVTT dosyası").setInputFiles({
    name: "tr.vtt",
    mimeType: "text/vtt",
    buffer: Buffer.from("WEBVTT\n\n00:00.000 --> 00:02.000\nMerhaba\n"),
  });
  await expect(page.getByText("Türkçe (tr)")).toBeVisible();

  await page.goto(courseUrl.replace("/edit", "/preview"));
  await page.getByRole("button", { name: "Oynatılan ders" }).click();
  const player = page.getByRole("group", {
    name: "Oynatılan ders video oynatıcı",
  });
  await expect(player).toBeVisible();

  // Wiring: watermark, no native download or context menu, speed capped, quality offered.
  await expect(player.getByText("Jane Manager")).toBeAttached();
  const el = player.locator("video");
  await expect(el).toHaveAttribute("controlslist", /nodownload/);
  const speeds = await player
    .getByLabel("Oynatma hızı")
    .locator("option")
    .allTextContents();
  expect(speeds.at(-1)).toBe("2x");
  await expect(player.getByLabel("Kalite")).toBeVisible();
  await expect(player.getByLabel("Altyazı")).toBeVisible();

  // Play, then pause, then resume.
  await player.getByRole("button", { name: "Oynat" }).click();
  await expect
    .poll(() => el.evaluate((v: HTMLVideoElement) => v.currentTime), {
      timeout: 20_000,
    })
    .toBeGreaterThan(0.5);
  await player.getByRole("button", { name: "Duraklat" }).click();
  const paused = await el.evaluate((v: HTMLVideoElement) => v.paused);
  expect(paused).toBe(true);

  // Keyboard: space toggles playback from the player itself.
  await player.focus();
  await page.keyboard.press("k");
  await expect(player.getByRole("button", { name: "Duraklat" })).toBeVisible();
  await page.keyboard.press("k");

  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // The files are not public: no session → 401; a participant → 404.
  const videoId =
    (await el.evaluate((v: HTMLVideoElement) => v.poster)).match(
      /videos\/([0-9a-f-]+)\//,
    )?.[1] ?? "";
  expect(videoId).not.toBe("");
  const anonymous = await (
    await browser.newContext()
  ).request.get(
    `http://localhost:3100/api/v1/videos/${videoId}/hls/master.m3u8`,
  );
  expect(anonymous.status()).toBe(401);

  const john = await (await browser.newContext()).newPage();
  await login(john, "john.doe@example.local", password);
  expect(
    (
      await john.request.get(`/api/v1/videos/${videoId}/hls/master.m3u8`)
    ).status(),
  ).toBe(404);
  expect(
    (
      await john.request.get(`/api/v1/videos/${videoId}/hls/v0/seg_00000.ts`)
    ).status(),
  ).toBe(404);
});

test("a video of several chunks uploads completely", async ({ page }) => {
  await login(page, "jane.manager@example.local", password);
  await page.goto("/courses");
  await page
    .getByRole("button", { name: /Yeni kurs|İlk kursu oluştur/ })
    .first()
    .click();
  await page.getByLabel("Kurs adı").fill(`Uzun video ${Date.now()}`);
  await page.getByRole("button", { name: "Oluştur" }).click();
  await page.waitForURL(/\/courses\/[0-9a-f-]+\/edit/);
  await page.getByLabel("Yeni bölüm başlığı").fill("Giriş");
  await page.getByRole("button", { name: "Bölüm ekle" }).click();
  const section = page.getByRole("region", { name: "Bölüm: Giriş" });
  await section.getByLabel("Giriş bölümüne yeni ders başlığı").fill("Uzun");
  await section.getByRole("button", { name: "Ders ekle" }).click();

  await section.getByLabel("Uzun için video dosyası").setInputFiles(bigClip);
  await expect(section.getByText("Sırada bekliyor…")).toBeVisible({
    timeout: 60_000,
  });
  await expect(section.getByText("Video yüklenemedi.")).toHaveCount(0);
});
