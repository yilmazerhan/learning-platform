import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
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

async function watchToTheEnd(page: Page) {
  const player = page.getByRole("group", { name: "Tek ders video oynatıcı" });
  await player.getByLabel("Oynatma hızı").selectOption("2");
  await player.getByRole("button", { name: "Oynat" }).click();
  await expect(
    page.getByRole("navigation", { name: "Müfredat" }).getByLabel("Tamamlandı"),
  ).toBeVisible({ timeout: 60_000 });
}

test("an instructor writes a section quiz, with errors explained and nothing lost on reload", async ({
  page,
}) => {
  await login(page, "jane.manager@example.local", password);
  await page.goto("/courses");
  await page
    .getByRole("button", { name: /Yeni kurs|İlk kursu oluştur/ })
    .first()
    .click();
  await page.getByLabel("Kurs adı").fill(`Sınav yazımı ${Date.now()}`);
  await page.getByRole("button", { name: "Oluştur" }).click();
  await page.waitForURL(/\/courses\/[0-9a-f-]+\/edit/);
  await page.getByLabel("Yeni bölüm başlığı").fill("Giriş");
  await page.getByRole("button", { name: "Bölüm ekle" }).click();
  await expect(page.getByText('"Giriş" bölümünde sınav yok.')).toBeVisible();

  await page.getByRole("button", { name: "Giriş bölümünün sınavı" }).click();
  const dialog = page.getByRole("dialog");
  // An empty question is refused with a reason.
  await dialog.getByRole("button", { name: "Kaydet" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();

  await dialog.getByLabel("Soru 1 metni").fill("Parola kaç karakter olmalı?");
  await dialog.getByLabel("Soru 1 şık 1 metni").fill("En az 12");
  await dialog.getByLabel("Soru 1 şık 2 metni").fill("4");
  await dialog.getByLabel("Geçme yüzdesi").fill("70");
  await dialog.getByRole("button", { name: "Soru ekle" }).click();
  await dialog.getByLabel("Soru 2 türü").selectOption("TRUE_FALSE");
  await dialog.getByLabel("Soru 2 metni").fill("Parola paylaşılabilir.");
  await dialog.getByLabel("Soru 2 şık 2 doğru").check();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole("button", { name: "Kaydet" }).click();

  const button = page.getByRole("button", { name: "Giriş bölümünün sınavı" });
  await expect(button).toContainText("Sınav: 2 soru");
  await expect(page.getByText('"Giriş" bölümünde sınav yok.')).toHaveCount(0);

  await page.reload();
  await page.getByRole("button", { name: "Giriş bölümünün sınavı" }).click();
  await expect(page.getByRole("dialog").getByLabel("Soru 1 metni")).toHaveValue(
    "Parola kaç karakter olmalı?",
  );
  await expect(
    page.getByRole("dialog").getByLabel("Geçme yüzdesi"),
  ).toHaveValue("70");
  // The instructor cannot change the number of attempts.
  await expect(
    page.getByRole("dialog").getByLabel("Deneme hakkı"),
  ).toBeDisabled();
});

test("TC6: three failures send the learner back to the videos; watching them again reopens the quiz; a pass completes the course", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const title = `Sınavlı kurs ${Date.now()}`;
  const courseId = seedPlayableCourse(title);

  await login(page, "john.doe@example.local", password);
  await page.goto(`/catalog/${courseId}`);
  await page.getByRole("button", { name: "Kursa kaydol" }).click();
  await page.getByRole("link", { name: "Öğrenmeye devam et" }).click();
  await page.waitForURL(new RegExp(`/learn/${courseId}`));

  const curriculum = page.getByRole("navigation", { name: "Müfredat" });
  await expect(curriculum.getByText("Sınav kilitli")).toBeVisible();
  await expect(
    curriculum.getByRole("button", { name: /sınavına gir/ }),
  ).toHaveCount(0);
  await watchToTheEnd(page);
  await expect(curriculum.getByText("Sınav açık")).toBeVisible();

  const answer = async (choice: string) => {
    await curriculum
      .getByRole("button", { name: /sınav(ına gir|a devam)/i })
      .click();
    await page.getByRole("radio", { name: choice }).check();
    await page.getByRole("button", { name: "Sınavı bitir" }).click();
  };

  // First failure: two attempts left. The page never contains the answer key.
  const started = page.waitForResponse(
    (r) =>
      r.url().includes("/attempts") &&
      r.request().method() === "POST" &&
      r.ok(),
  );
  await curriculum.getByRole("button", { name: /sınavına gir/ }).click();
  const attemptId = (await (await started).json()).data.id as string;
  expect(
    JSON.stringify(
      await (await page.request.get(`/api/v1/attempts/${attemptId}`)).json(),
    ),
  ).not.toMatch(/isCorrect|correct/i);
  await page.getByRole("radio", { name: "Yanlış şık" }).check();
  await page.getByRole("button", { name: "Sınavı bitir" }).click();
  await expect(page.getByText("Geçemediniz.")).toBeVisible();
  await expect(page.getByText(/Kalan deneme hakkınız:/)).toContainText("2");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Someone else cannot read or finish this attempt, and no request can set a score.
  const other = await (await browser.newContext()).newPage();
  await login(other, "admin@example.local", password);
  const csrf =
    (await other.context().cookies()).find((c) => c.name === "ca_csrf")
      ?.value ?? "";
  expect(
    (await other.request.get(`/api/v1/attempts/${attemptId}`)).status(),
  ).toBe(404);
  expect(
    (
      await other.request.post(`/api/v1/attempts/${attemptId}/submit`, {
        headers: { "x-csrf-token": csrf },
        data: { answers: [] },
      })
    ).status(),
  ).toBe(404);
  expect(
    (
      await other.request.post(`/api/v1/attempts/${attemptId}/submit`, {
        headers: { "x-csrf-token": csrf },
        data: { answers: [], score: 100, passed: true },
      })
    ).status(),
  ).toBe(422);

  await page.getByRole("button", { name: "Derse dön" }).click();
  await answer("Yanlış şık");
  await expect(page.getByText(/Kalan deneme hakkınız:/)).toContainText("1");
  await page.getByRole("button", { name: "Derse dön" }).click();
  await answer("Yanlış şık");

  // The third failure: back to the videos.
  await expect(page.getByText(/videolarını yeniden izlemeniz/)).toBeVisible();
  await page.getByRole("button", { name: "Videolara dön" }).click();
  await expect(curriculum.getByText("Yeniden izleyin").first()).toBeVisible();
  await expect(
    curriculum.getByRole("button", { name: /sınav(ına gir|a devam)/i }),
  ).toHaveCount(0);
  expect(
    (
      await page.request.post(
        `/api/v1/quizzes/${(await (await page.request.get(`/api/v1/courses/${courseId}/learning`)).json()).data.sections[0].quiz.quizId}/attempts`,
        {
          headers: {
            "x-csrf-token": await page
              .context()
              .cookies()
              .then((c) => c.find((x) => x.name === "ca_csrf")?.value ?? ""),
          },
          data: {},
        },
      )
    ).status(),
  ).toBe(409);

  // Watch the video again: the quiz reopens with a fresh set of attempts.
  await watchToTheEnd(page);
  await expect(curriculum.getByText("Sınav açık")).toBeVisible();
  await expect(
    curriculum.getByRole("button", { name: /sınavına gir/ }),
  ).toContainText("kalan hak: 3");

  await answer("Doğru şık");
  await expect(page.getByText(/^Geçtiniz\./)).toBeVisible();
  await expect(
    page.getByText("Tebrikler, eğitimi tamamladınız."),
  ).toBeVisible();
  await expect(page.getByText("Doğru cevap: Doğru şık")).toBeVisible();
  await page.getByRole("button", { name: "Derslere dön" }).click();
  await expect(curriculum.getByText("Sınav geçildi")).toBeVisible();

  await page.goto("/dashboard");
  await expect(
    page.getByRole("region", { name: "Tamamlananlar" }).getByText(title),
  ).toBeVisible();

  // TC7: the worker issues the certificate; only its owner can download it.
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
    { stdio: "ignore", timeout: 120_000 },
  );
  await page.goto("/certificates");
  const row = page.getByRole("row", { name: new RegExp(title) });
  await expect(row.getByText("Geçerli")).toBeVisible();
  const number = (await row.locator("td").nth(1).innerText()).trim();
  expect(number).toMatch(/^SRT-/);
  const pdf = await page.request.get(
    `/api/v1/certificates/${(await (await page.request.get("/api/v1/certificates/mine")).json()).data[0].id}/download`,
  );
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // The admin sees it in the register and can verify it, but cannot download it.
  const boss = await (await browser.newContext()).newPage();
  await login(boss, "admin@example.local", password);
  const certId = (
    await (await page.request.get("/api/v1/certificates/mine")).json()
  ).data[0].id;
  expect(
    (
      await boss.request.get(`/api/v1/certificates/${certId}/download`)
    ).status(),
  ).toBe(404);
  await boss.goto(`/verify/${number}`);
  await expect(boss.getByText("Sertifika geçerli")).toBeVisible();

  await boss.goto("/certificates");
  await boss
    .getByRole("button", {
      name: new RegExp(`${number} sertifikasını iptal et`),
    })
    .click();
  await boss.getByLabel("İptal gerekçesi").fill("Hatalı kayıt");
  await Promise.all([
    boss.waitForResponse((r) => r.url().includes("/revoke") && r.ok()),
    boss.getByRole("dialog").getByRole("button", { name: "İptal et" }).click(),
  ]);
  await boss.goto(`/verify/${number}`);
  await expect(boss.getByText(/Sertifika geçersiz/)).toBeVisible();
  expect(
    (
      await page.request.get(`/api/v1/certificates/${certId}/download`)
    ).status(),
  ).toBe(409);
});
