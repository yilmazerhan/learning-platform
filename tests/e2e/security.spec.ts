import { expect, test } from "@playwright/test";
import { login, readSeededPassword } from "./support/demo-accounts";

let password: string;
test.beforeAll(() => {
  password = readSeededPassword();
});

test("pages and API answers carry the security headers, with no inline script allowed", async ({
  page,
}) => {
  const res = await page.request.get("/login");
  const h = res.headers();
  const csp = h["content-security-policy"];
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["referrer-policy"]).toBeTruthy();
  expect(h["strict-transport-security"]).toContain("max-age=");
  expect((await page.request.get("/api/v1/catalog?q=%00")).status()).toBe(400);
});

test("a refused request is recorded; a flood of reports from one person is slowed down", async ({
  browser,
}) => {
  const john = await (await browser.newContext()).newPage();
  await login(john, "john.doe@example.local", password);
  expect((await john.request.get("/api/v1/assignments")).status()).toBe(403);

  const admin = await (await browser.newContext()).newPage();
  await login(admin, "admin@example.local", password);
  const logs = await (
    await admin.request.get(
      "/api/v1/admin/audit-logs?action=AUTHZ_DENIED&pageSize=50",
    )
  ).json();
  const mine = logs.data.filter(
    (l: { entityId: string; actorEmail: string }) =>
      l.actorEmail === "john.doe@example.local" &&
      l.entityId === "/api/v1/assignments",
  );
  expect(mine.length).toBeGreaterThan(0);

  const chain = await (
    await admin.request.get("/api/v1/admin/audit-logs/verify")
  ).json();
  expect(chain.data.ok).toBe(true);
  expect(
    (await john.request.get("/api/v1/admin/audit-logs/verify")).status(),
  ).toBe(403);

  // The watch signal is limited per person (90 a minute).
  const csrf =
    (await john.context().cookies()).find((c) => c.name === "ca_csrf")?.value ??
    "";
  const lesson = "00000000-0000-4000-8000-000000000001";
  const statuses: number[] = [];
  for (let i = 0; i < 100; i++) {
    statuses.push(
      (
        await john.request.post(`/api/v1/lessons/${lesson}/progress`, {
          headers: { "x-csrf-token": csrf },
          data: { intervals: [] },
        })
      ).status(),
    );
  }
  expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
  expect(statuses.slice(0, 50).every((s) => s === 404)).toBe(true);
});
