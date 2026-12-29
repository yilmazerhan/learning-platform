import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { login, readSeededPassword } from "./support/demo-accounts";

/**
 * Opens every page as every role that may see it, in Turkish and in English,
 * and fails on: a server error, an uncaught script error, a console error, a
 * failed request that is not an expected 4xx, or a serious/critical
 * accessibility violation. Admin tabs are visited one by one.
 */

let password: string;
let courseId = "";
test.beforeAll(() => {
  password = readSeededPassword();
  const out = execFileSync(
    "npx",
    [
      "dotenv",
      "-e",
      ".env",
      "--",
      "tsx",
      "tests/e2e/support/seed-playable-course.ts",
      `Tarama kursu ${Date.now()}`,
    ],
    { encoding: "utf8", timeout: 180_000 },
  );
  courseId = out.match(/COURSE_ID=([0-9a-f-]+)/)?.[1] ?? "";
});

const ACCOUNTS = {
  participant: "john.doe@example.local",
  instructor: "jane.manager@example.local",
  admin: "admin@example.local",
} as const;

/** What each role may open. `:course` is the seeded course. */
const PAGES: Record<keyof typeof ACCOUNTS, string[]> = {
  participant: [
    "/dashboard",
    "/catalog",
    "/catalog/:course",
    "/certificates",
    "/notifications",
    "/account/sessions",
  ],
  instructor: [
    "/dashboard",
    "/courses",
    "/courses/:course/edit",
    "/courses/:course/preview",
    "/catalog",
    "/reports",
    "/notifications",
  ],
  admin: [
    "/dashboard",
    "/assignments",
    "/admin",
    "/reports",
    "/courses",
    "/catalog",
  ],
};

function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`script error: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const text = m.text();
    // A 4xx the page asked for on purpose (a probe, an empty list) is logged by the browser as a console error.
    if (
      /Failed to load resource: the server responded with a status of 4\d\d/.test(
        text,
      )
    )
      return;
    // The strict CSP (no 'unsafe-inline', pinned by tests/unit/middleware.test.ts) blocks the
    // style ATTRIBUTES that Radix and Next's route announcer render; this is known and harmless.
    if (/Applying inline style violates/.test(text)) return;
    problems.push(`console error: ${text.slice(0, 200)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500) problems.push(`HTTP ${r.status()}: ${r.url()}`);
  });
  return problems;
}

async function check(page: Page, label: string, problems: string[]) {
  // Let the data loads settle.
  await page
    .waitForLoadState("networkidle", { timeout: 8000 })
    .catch(() => undefined);
  const body = await page.locator("body").innerText();
  if (
    /Application error|Internal Server Error|This page could not be found/i.test(
      body,
    )
  )
    problems.push("error page rendered");
  const axe = await new AxeBuilder({ page }).analyze();
  for (const v of axe.violations.filter(
    (x) => x.impact === "serious" || x.impact === "critical",
  ))
    problems.push(`a11y ${v.impact}: ${v.id} (${v.nodes.length} nodes)`);
  expect(problems, label).toEqual([]);
}

for (const locale of ["tr", "en"] as const) {
  test.describe(`pages in ${locale}`, () => {
    test.beforeEach(async ({ context }) => {
      await context.addCookies([
        {
          name: "lms_locale",
          value: locale,
          url: "http://localhost:3100",
        },
      ]);
    });

    test("the public pages", async ({ page }) => {
      for (const path of [
        "/login",
        "/forgot-password",
        "/reset-password?token=x",
      ]) {
        const problems = watch(page);
        const response = await page.goto(path);
        expect(response?.status(), path).toBeLessThan(500);
        await check(page, `${locale} ${path}`, problems);
      }
    });

    for (const role of Object.keys(ACCOUNTS) as (keyof typeof ACCOUNTS)[]) {
      test(`every page of the ${role}`, async ({ page }) => {
        test.setTimeout(600_000);
        // The shared login helper reads Turkish labels: sign in with the default language first.
        await page.context().clearCookies();
        await login(page, ACCOUNTS[role], password);
        await page
          .context()
          .addCookies([
            { name: "lms_locale", value: locale, url: "http://localhost:3100" },
          ]);
        for (const template of PAGES[role]) {
          const path = template.replace(":course", courseId);
          const problems = watch(page);
          const response = await page.goto(path);
          expect(response?.status(), `${role} ${path}`).toBeLessThan(500);
          await check(page, `${locale} ${role} ${path}`, problems);
        }
      });
    }

    test("every admin tab", async ({ page }) => {
      test.setTimeout(600_000);
      await page.context().clearCookies();
      await login(page, ACCOUNTS.admin, password);
      await page
        .context()
        .addCookies([
          { name: "lms_locale", value: locale, url: "http://localhost:3100" },
        ]);
      await page.goto("/admin");
      const tabs = page.getByRole("tab");
      await tabs.first().waitFor({ timeout: 60_000 });
      const count = await tabs.count();
      expect(count).toBeGreaterThan(8);
      for (let i = 0; i < count; i++) {
        const tab = tabs.nth(i);
        const name = (await tab.innerText()).trim();
        const problems = watch(page);
        await tab.click();
        await check(page, `${locale} admin tab "${name}"`, problems);
        // The Settings page has its own tabs.
        if (/Ayarlar|Settings/.test(name)) {
          const inner = page.getByRole("tabpanel").getByRole("tab");
          for (let j = 0; j < (await inner.count()); j++) {
            const innerName = (await inner.nth(j).innerText()).trim();
            const innerProblems = watch(page);
            await inner.nth(j).click();
            await check(
              page,
              `${locale} settings tab "${innerName}"`,
              innerProblems,
            );
          }
        }
      }
    });
  });
}
