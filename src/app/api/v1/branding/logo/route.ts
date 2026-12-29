import { Readable } from "node:stream";
import { NextResponse, type NextRequest } from "next/server";
import { readLogo } from "@/modules/branding";

/**
 * Public on purpose: the logo is shown on the login page. It is not a
 * secret and is always a re-encoded PNG, never user-supplied bytes.
 */
export async function GET(request: NextRequest) {
  const logo = await readLogo();
  if (!logo) return new NextResponse(null, { status: 404 });

  const etag = `"${logo.etag}"`;
  if (request.headers.get("if-none-match") === etag) {
    logo.stream.destroy();
    return new NextResponse(null, { status: 304, headers: { ETag: etag } });
  }
  return new NextResponse(Readable.toWeb(logo.stream) as ReadableStream, {
    headers: {
      "Content-Type": logo.mime,
      "Cache-Control": "public, max-age=300, must-revalidate",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
