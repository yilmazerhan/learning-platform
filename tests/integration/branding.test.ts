// @vitest-environment node
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { acceptCurrentNotice } from "../support/consent";
import { config } from "@/server/config";
import { createSession, SESSION_COOKIE_NAME } from "@/modules/auth/session";
import {
  getFaviconInfo,
  readFavicon,
  removeFavicon,
  setFavicon,
  getLogoInfo,
  getPlatformName,
  removeLogo,
  setLogo,
  updatePlatformName,
} from "@/modules/branding";
import { FileRejectedError } from "@/server/http/handler";
import { GET as getPublicLogo } from "@/app/api/v1/branding/logo/route";
import { GET as getFaviconRoute } from "@/app/favicon.ico/route";
import { PUT as putName } from "@/app/api/v1/admin/branding/route";
import { bootstrapSystemData } from "../../prisma/lib/bootstrap-system-data";

const CSRF_TOKEN = "test-csrf-token";
const createdUserIds: string[] = [];
let storageDir: string;
let originalName: string;

beforeAll(async () => {
  await bootstrapSystemData(prisma);
  storageDir = await mkdtemp(path.join(tmpdir(), "lms-brand-test-"));
  config.STORAGE_PATH = storageDir;
  originalName = await getPlatformName();
});

afterAll(async () => {
  await removeLogo(await adminId());
  await removeFavicon(await adminId());
  await prisma.systemSetting.update({
    where: { key: "platform.name" },
    data: { value: originalName },
  });
  if (createdUserIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await rm(storageDir, { recursive: true, force: true });
  await prisma.$disconnect();
});

async function makeUser(roleKey: "ADMIN" | "PARTICIPANT") {
  const user = await prisma.user.create({
    data: {
      email: `brand-${randomUUID()}@editortest.local`,
      displayName: "Brand Tester",
      firstName: "Brand",
      lastName: "Tester",
      authProvider: "LOCAL",
      passwordHash: "argon2id$fake$hash$for$testing",
    },
  });
  createdUserIds.push(user.id);
  await acceptCurrentNotice(user.id);
  const role = await prisma.role.findUniqueOrThrow({ where: { key: roleKey } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  const { cookieValue } = await createSession({
    userId: user.id,
    authProvider: "LOCAL",
  });
  return { user, cookieValue };
}

let cachedAdmin: string | undefined;
async function adminId() {
  cachedAdmin ??= (await makeUser("ADMIN")).user.id;
  return cachedAdmin;
}

async function png(width = 800, height = 400) {
  return sharp({
    create: { width, height, channels: 3, background: "#336699" },
  })
    .png()
    .toBuffer();
}

function nameRequest(cookieValue: string, name: string) {
  return new NextRequest("http://localhost:3000/api/v1/admin/branding", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      origin: config.APP_URL,
      cookie: `${SESSION_COOKIE_NAME}=${cookieValue}; ${config.CSRF_COOKIE_NAME}=${CSRF_TOKEN}`,
      "x-csrf-token": CSRF_TOKEN,
    },
    body: JSON.stringify({ name }),
  });
}

describe("platform name", () => {
  it("updates and audits the name", async () => {
    const actor = await adminId();
    await updatePlatformName("Kron Akademi", actor);
    expect(await getPlatformName()).toBe("Kron Akademi");
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "PLATFORM_NAME_UPDATED", actorId: actor },
      orderBy: { createdAt: "desc" },
    });
    expect(audit.metadata).toMatchObject({ after: "Kron Akademi" });
  });

  it("is editable by an admin and forbidden to a participant, over the API", async () => {
    const admin = await makeUser("ADMIN");
    const participant = await makeUser("PARTICIPANT");
    expect(
      (await putName(nameRequest(admin.cookieValue, "Yeni Ad"))).status,
    ).toBe(200);
    expect(
      (await putName(nameRequest(participant.cookieValue, "Hack"))).status,
    ).toBe(403);
    expect(await getPlatformName()).toBe("Yeni Ad");
  });

  it("rejects an empty or over-long name", async () => {
    const admin = await makeUser("ADMIN");
    expect((await putName(nameRequest(admin.cookieValue, "   "))).status).toBe(
      422,
    );
    expect(
      (await putName(nameRequest(admin.cookieValue, "x".repeat(61)))).status,
    ).toBe(422);
  });
});

describe("logo", () => {
  it("re-encodes an uploaded image to a PNG no larger than 512px", async () => {
    const info = await setLogo(await png(2000, 1000), await adminId());
    expect(info.present).toBe(true);
    expect(info.width).toBe(512);
    expect(info.height).toBe(256);

    const response = await getPublicLogo(
      new NextRequest("http://localhost:3000/api/v1/branding/logo"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    const body = Buffer.from(await response.arrayBuffer());
    expect((await sharp(body).metadata()).format).toBe("png");
  });

  it("answers 304 to a matching ETag", async () => {
    await setLogo(await png(), await adminId());
    const first = await getPublicLogo(
      new NextRequest("http://localhost:3000/api/v1/branding/logo"),
    );
    const etag = first.headers.get("etag");
    expect(etag).toBeTruthy();
    const second = await getPublicLogo(
      new NextRequest("http://localhost:3000/api/v1/branding/logo", {
        headers: { "if-none-match": etag as string },
      }),
    );
    expect(second.status).toBe(304);
  });

  it("rejects SVG", async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    await expect(setLogo(svg, await adminId())).rejects.toBeInstanceOf(
      FileRejectedError,
    );
  });

  it("rejects a non-image file even if it claims to be one", async () => {
    await expect(
      setLogo(Buffer.from("MZ not an image at all"), await adminId()),
    ).rejects.toBeInstanceOf(FileRejectedError);
  });

  it("replaces the previous file on disk and removes everything on delete", async () => {
    const actor = await adminId();
    await setLogo(await png(), actor);
    const first = await prisma.brandAsset.findUniqueOrThrow({
      where: { kind: "LOGO" },
    });
    await setLogo(await png(300, 300), actor);
    const second = await prisma.brandAsset.findUniqueOrThrow({
      where: { kind: "LOGO" },
    });
    expect(second.storageKey).not.toBe(first.storageKey);

    await removeLogo(actor);
    expect((await getLogoInfo()).present).toBe(false);
    const gone = await getPublicLogo(
      new NextRequest("http://localhost:3000/api/v1/branding/logo"),
    );
    expect(gone.status).toBe(404);
  });
});

describe("favicon", () => {
  /** A one-image .ico: header, a 16x16 directory entry, then PNG data. */
  async function ico() {
    const image = await png(16, 16);
    const header = Buffer.alloc(22);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2); // type: icon
    header.writeUInt16LE(1, 4); // one image
    header[6] = 16;
    header[7] = 16;
    header.writeUInt16LE(1, 10); // planes
    header.writeUInt16LE(32, 12); // bits per pixel
    header.writeUInt32LE(image.length, 14);
    header.writeUInt32LE(22, 18);
    return Buffer.concat([header, image]);
  }

  async function get() {
    return getFaviconRoute(
      new NextRequest("http://localhost:3000/favicon.ico"),
    );
  }

  it("serves the shipped icon until one is uploaded", async () => {
    await removeFavicon(await adminId());
    expect((await getFaviconInfo()).present).toBe(false);
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/x-icon");
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(100);
  });

  it("re-encodes a PNG to 64 x 64 and serves it with an ETag", async () => {
    const info = await setFavicon(await png(300, 100), await adminId());
    expect(info.present).toBe(true);
    const response = await get();
    expect(response.headers.get("content-type")).toBe("image/png");
    const meta = await sharp(
      Buffer.from(await response.arrayBuffer()),
    ).metadata();
    expect([meta.width, meta.height]).toEqual([64, 64]);

    const etag = response.headers.get("etag");
    expect(etag).toBeTruthy();
    const again = await getFaviconRoute(
      new NextRequest("http://localhost:3000/favicon.ico", {
        headers: { "if-none-match": etag ?? "" },
      }),
    );
    expect(again.status).toBe(304);
  });

  it("keeps an .ico as uploaded, and a new upload replaces the old file", async () => {
    const before = await readFavicon();
    before?.stream.destroy();
    const data = await ico();
    await setFavicon(data, await adminId());
    const response = await get();
    expect(response.headers.get("content-type")).toBe("image/x-icon");
    expect(Buffer.from(await response.arrayBuffer()).equals(data)).toBe(true);
  });

  it("refuses SVG and anything that is not an image", async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    await expect(setFavicon(svg, await adminId())).rejects.toBeInstanceOf(
      FileRejectedError,
    );
    await expect(
      setFavicon(Buffer.from("not an image"), await adminId()),
    ).rejects.toBeInstanceOf(FileRejectedError);
  });

  it("goes back to the shipped icon when removed", async () => {
    await removeFavicon(await adminId());
    expect((await getFaviconInfo()).present).toBe(false);
    expect((await get()).headers.get("content-type")).toBe("image/x-icon");
  });
});
