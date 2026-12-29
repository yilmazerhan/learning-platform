import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("after three failed sign-ins the form asks for a verification code", async ({
  page,
}) => {
  const ghost = `ghost-${randomUUID()}@example.local`;
  await page.goto("/login");
  const captchaInput = page.getByLabel(/Doğrulama kodu|Verification code/);
  await expect(captchaInput).toHaveCount(0);

  for (let i = 0; i < 3; i++) {
    await page
      .getByLabel(/E-posta veya kullanıcı adı|Email or username/)
      .fill(ghost);
    await page.getByLabel(/^(Parola|Password)$/).fill("wrong-password-1");
    await page.getByRole("button", { name: /Giriş yap|Sign in/ }).click();
    await expect(page.locator("form [role=alert]")).toBeVisible();
  }

  await expect(captchaInput).toBeVisible();
  const image = page.getByRole("img", {
    name: /Doğrulama kodu görseli|Verification code image/,
  });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);

  // Without an answer nothing is sent.
  await page.getByRole("button", { name: /Giriş yap|Sign in/ }).click();
  await expect(page.locator("form [role=alert]")).toContainText(
    /doğrulama kodunu girin|Enter the verification code/i,
  );

  // A wrong answer is refused and the form brings a fresh image.
  const before = await image.getAttribute("src");
  await captchaInput.fill("ABCDE");
  await page.getByRole("button", { name: /Giriş yap|Sign in/ }).click();
  await expect(page.locator("form [role=alert]")).toContainText(
    /Doğrulama kodu hatalı|verification code is wrong/i,
  );
  await expect.poll(() => image.getAttribute("src")).not.toBe(before);
});
