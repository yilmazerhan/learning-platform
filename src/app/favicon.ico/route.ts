import { Readable } from "node:stream";
import { NextResponse, type NextRequest } from "next/server";
import { readDefaultFavicon, readFavicon } from "@/modules/branding";

// `/favicon.ico` is a metadata route that Next.js would otherwise prerender at
// build time, when the database may not be migrated yet (and the icon can change at runtime).
export const dynamic = "force-dynamic";

/**
 * The browser tab icon: the uploaded one, otherwise the one shipped with the
 * platform. Public on purpose (the login page needs it) and outside the
 * middleware matcher. The page links it as `/favicon.ico?v=<hash>` so a new
 * upload shows up without waiting for the browser's icon cache.
 */
export async function GET(request: NextRequest) {
  const icon = await readFavicon();
  const headers = {
    "Cache-Control": "public, max-age=300, must-revalidate",
    "X-Content-Type-Options": "nosniff",
  };
  if (!icon) {
    return new NextResponse(new Uint8Array(await readDefaultFavicon()), {
      headers: { ...headers, "Content-Type": "image/x-icon" },
    });
  }
  const etag = `"${icon.etag}"`;
  if (request.headers.get("if-none-match") === etag) {
    icon.stream.destroy();
    return new NextResponse(null, { status: 304, headers: { ETag: etag } });
  }
  return new NextResponse(Readable.toWeb(icon.stream) as ReadableStream, {
    headers: { ...headers, "Content-Type": icon.mime, ETag: etag },
  });
}
