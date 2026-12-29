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
  clip = path.join(mkdtempSync(path.join(tmpdir(), "e2e-pub-")), "ders.mp4");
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

test("an instructor publishes, the live version is frozen, and a new version can be opened and compared", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await login(page, "jane.manager@example.local", password);
  await page.goto("/courses");
  await page
    .getByRole("button", { name: /Yeni kurs|İlk kursu oluştur/ })
    .first()
    .click();
  await page.getByLabel("Kurs adı").fill(`Yayın ${Date.now()}`);
  await page.getByRole("button", { name: "Oluştur" }).click();
  await page.waitForURL(/\/courses\/[0-9a-f-]+\/edit/);

  // An empty course says what is missing, and offers publishing that fails clearly.
  await expect(page.getByText("Yayına hazır olması için:")).toBeVisible();
  await expect(page.getByText("En az bir bölüm ekleyin.")).toBeVisible();

  await page.getByLabel("Yeni bölüm başlığı").fill("Giriş");
  await page.getByRole("button", { name: "Bölüm ekle" }).click();
  const section = page.getByRole("region", { name: "Bölüm: Giriş" });
  await section.getByLabel("Giriş bölümüne yeni ders başlığı").fill("Tanıtım");
  await section.getByRole("button", { name: "Ders ekle" }).click();
  await expect(page.getByText('"Tanıtım" dersinde video yok.')).toBeVisible();
  await expect(page.getByText('"Giriş" bölümünde sınav yok.')).toBeVisible();

  // Every section needs a quiz before it can go live.
  await section.getByRole("button", { name: "Giriş bölümünün sınavı" }).click();
  const quiz = page.getByRole("dialog");
  await quiz.getByLabel("Soru 1 metni").fill("Bu bir deneme sorusu mu?");
  await quiz.getByLabel("Soru 1 şık 1 metni").fill("Evet");
  await quiz.getByLabel("Soru 1 şık 2 metni").fill("Hayır");
  await quiz.getByRole("button", { name: "Kaydet" }).click();
  await expect(page.getByText('"Giriş" bölümünde sınav yok.')).toHaveCount(0);

  await section.getByLabel("Tanıtım için video dosyası").setInputFiles(clip);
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
      stdio: "ignore",
      timeout: 120_000,
    },
  );
  await page.reload();
  await expect(page.getByText("Yayına hazır olması için:")).toHaveCount(0);

  // Publish, with a confirmation that names the consequence.
  await page.getByRole("button", { name: "Yayımla" }).click();
  await expect(page.getByText(/bundan sonra değiştirilemez/)).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Yayımla" })
    .click();
  await expect(page.getByText("Sürüm 1: Yayında")).toBeVisible();

  // Frozen: no edit controls, and the API refuses too.
  await expect(page.getByText(/değiştirilemez/).first()).toBeVisible();
  await expect(page.getByLabel("Ders başlığı", { exact: true })).toBeDisabled();
  const id = page.url().match(/courses\/([0-9a-f-]+)\/edit/)?.[1] ?? "";
  const csrf =
    (await page.context().cookies()).find((c) => c.name === "ca_csrf")?.value ??
    "";
  const frozen = await page.request.patch(`/api/v1/courses/${id}/version`, {
    headers: { "x-csrf-token": csrf },
    data: { title: "Hack" },
  });
  expect(frozen.status()).toBe(409);

  // A new version opens as a draft that can be edited and compared.
  await page.getByRole("button", { name: "Yeni sürüm aç" }).click();
  await expect(page.getByText("Sürüm 2: Taslak")).toBeVisible();
  await page
    .getByLabel("Ders başlığı", { exact: true })
    .fill("Tanıtım (güncel)");
  // Wait for the rename to reach the server before comparing against it.
  await Promise.all([
    page.waitForResponse(
      (r) =>
        /\/lessons\//.test(r.url()) &&
        r.request().method() === "PATCH" &&
        r.ok(),
    ),
    page.getByLabel("Ders başlığı", { exact: true }).blur(),
  ]);
  await expect(page.getByLabel("Ders başlığı", { exact: true })).toHaveValue(
    "Tanıtım (güncel)",
  );
  await page.getByRole("button", { name: "Yayındakiyle karşılaştır" }).click();
  await expect(page.getByLabel("Sürüm karşılaştırması")).toContainText(
    'Başlık: "Tanıtım" → "Tanıtım (güncel)"',
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.getByRole("button", { name: "Yayımla" }).click();
  await expect(page.getByText(/sürüm 1 arşivlenir/)).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Yayımla" })
    .click();
  await expect(page.getByText("Sürüm 2: Yayında")).toBeVisible();
});
