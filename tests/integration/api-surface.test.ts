// @vitest-environment node
/// <reference types="vite/client" />
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { createSession, SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { hashPassword } from "@/modules/auth/local";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";
import { acceptCurrentNotice } from "../support/consent";

/**
 * A sweep over EVERY API route handler (discovered from the file tree, so a
 * new route is covered the day it is added):
 *   1. without a session: only the listed public routes may answer anything
 *      but 401/403; nothing may answer 5xx;
 *   2. as a participant and as an admin, with a nil id and with an empty and a
 *      garbage body: nothing may answer 5xx (a 4xx is the right answer to
 *      input that makes no sense).
 * Routes with side effects on the outside world are skipped for the mutating
 * calls, with the reason next to them.
 */

type Handler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string | string[]>> },
) => Promise<Response>;
type RouteModule = Partial<
  Record<"GET" | "POST" | "PUT" | "PATCH" | "DELETE", Handler>
>;

const files = import.meta.glob<RouteModule>("/src/app/api/**/route.ts");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/** Reachable without a session, by design. Anything else answering 2xx/4xx other than 401/403 unauthenticated is a finding. */
const PUBLIC = new Set([
  "/api/health",
  "/api/ready",
  "/api/v1/branding/logo",
  "/api/v1/auth/login",
  "/api/v1/auth/logout",
  "/api/v1/auth/logout-all",
  "/api/v1/auth/session",
  "/api/v1/auth/methods",
  "/api/v1/auth/captcha",
  "/api/v1/auth/password/forgot",
  "/api/v1/auth/password/reset",
  "/api/v1/auth/saml/login",
  "/api/v1/auth/saml/acs",
  "/api/v1/auth/saml/metadata",
  "/api/v1/certificates/verify/[number]",
]);

/** Mutating calls with effects outside this process (mail, LDAP, TLS, file system): their input handling is covered by their own tests. */
const SKIP_MUTATIONS = new Set([
  "/api/v1/admin/email/test",
  "/api/v1/admin/directory/test",
  "/api/v1/admin/directory/sync",
  "/api/v1/admin/certificate",
  "/api/v1/auth/saml/acs",
]);

const NIL = "00000000-0000-4000-8000-000000000000";
const CSRF = "csrf-for-the-sweep";

function routePath(file: string): string {
  return file.replace("/src/app", "").replace(/\/route\.ts$/, "");
}

/** `[id]` -> a nil UUID, `[...path]` -> segments, a few named ones that are not UUIDs. */
function paramsFor(path: string): Record<string, string | string[]> {
  const params: Record<string, string | string[]> = {};
  for (const m of path.matchAll(/\[(\.\.\.)?(\w+)\]/g)) {
    const [, rest, name] = m;
    if (rest) params[name] = ["a", "b"];
    else if (name === "roleKey") params[name] = "NO_SUCH_ROLE";
    else if (name === "number") params[name] = "SRT-0000-0000-0000";
    else if (name === "language") params[name] = "tr";
    else if (name === "key") params[name] = "no-such-key";
    else params[name] = NIL;
  }
  return params;
}

function urlFor(path: string, params: Record<string, string | string[]>) {
  let url = path;
  for (const [name, value] of Object.entries(params)) {
    url = url.replace(
      new RegExp(`\\[(\\.\\.\\.)?${name}\\]`),
      Array.isArray(value) ? value.join("/") : value,
    );
  }
  return `http://localhost:3000${url}`;
}

function request(
  method: string,
  url: string,
  options: { cookie?: string; body?: string; contentType?: string } = {},
) {
  const headers = new Headers({
    origin: config.APP_URL,
    "x-forwarded-for": "10.99.0.1",
  });
  const cookies: string[] = [];
  if (options.cookie) cookies.push(`${SESSION_COOKIE_NAME}=${options.cookie}`);
  if (method !== "GET") {
    cookies.push(`${config.CSRF_COOKIE_NAME}=${CSRF}`);
    headers.set("x-csrf-token", CSRF);
    headers.set("content-type", options.contentType ?? "application/json");
  }
  if (cookies.length) headers.set("cookie", cookies.join("; "));
  return new NextRequest(url, {
    method,
    headers,
    body: method === "GET" ? undefined : (options.body ?? "{}"),
  });
}

const userIds: string[] = [];
let participantCookie: string;
let adminCookie: string;

async function sessionOf(roleKey: string): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `sweep-${roleKey.toLowerCase()}-${randomUUID()}@sweep.local`,
      displayName: `Sweep ${roleKey}`,
      firstName: "Sweep",
      lastName: roleKey,
      authProvider: "LOCAL",
      passwordHash: await hashPassword("Correct-Horse-9"),
      status: "ACTIVE",
    },
  });
  userIds.push(user.id);
  const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  await acceptCurrentNotice(user.id);
  return (await createSession({ userId: user.id, authProvider: "LOCAL" }))
    .cookieValue;
}

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  participantCookie = await sessionOf("PARTICIPANT");
  adminCookie = await sessionOf("ADMIN");
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

const routes = Object.entries(files)
  .map(([file, load]) => ({ file, path: routePath(file), load }))
  .sort((a, b) => a.path.localeCompare(b.path));

describe("the API surface", () => {
  it("finds the routes (a sanity check on the discovery)", () => {
    expect(routes.length).toBeGreaterThan(100);
  });

  it("answers an unauthenticated caller with 401/403 everywhere except the documented public routes, and never with a 5xx", async () => {
    const problems: string[] = [];
    for (const { path, load } of routes) {
      const mod = await load();
      const params = paramsFor(path);
      for (const method of METHODS) {
        const handler = mod[method];
        if (!handler) continue;
        const response = await handler(request(method, urlFor(path, params)), {
          params: Promise.resolve(params),
        });
        const label = `${method} ${path} -> ${response.status}`;
        if (response.status >= 500) problems.push(`5xx: ${label}`);
        else if (
          !PUBLIC.has(path) &&
          response.status !== 401 &&
          response.status !== 403
        )
          problems.push(`not protected: ${label}`);
      }
    }
    expect(problems).toEqual([]);
  }, 240_000);

  for (const who of ["participant", "admin"] as const) {
    it(`never answers 5xx to the ${who} for a nil id, an empty body or garbage`, async () => {
      const cookie = who === "admin" ? adminCookie : participantCookie;
      const problems: string[] = [];
      for (const { path, load } of routes) {
        if (PUBLIC.has(path) && !path.includes("/auth/password")) continue;
        const mod = await load();
        const params = paramsFor(path);
        const url = urlFor(path, params);
        for (const method of METHODS) {
          const handler = mod[method];
          if (!handler) continue;
          if (method !== "GET" && SKIP_MUTATIONS.has(path)) continue;
          // Garbage bodies only make sense for calls that take one.
          const bodies =
            method === "GET"
              ? [undefined]
              : [
                  "{}",
                  '{"__proto__":{"x":1},"id":[],"name":{"$ne":1}}',
                  "[[[[[[",
                  "x".repeat(2000),
                ];
          for (const body of bodies) {
            const response = await handler(
              request(method, url, { cookie, body }),
              { params: Promise.resolve(params) },
            );
            if (response.status >= 500)
              problems.push(
                `${who}: ${method} ${path} body=${String(body).slice(0, 20)} -> ${response.status}`,
              );
          }
        }
      }
      expect(problems).toEqual([]);
    }, 480_000);
  }
});
