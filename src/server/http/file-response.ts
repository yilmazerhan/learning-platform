import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import type { DeliveredFile } from "@/modules/media";

/** A streamed, per-user file: never shared-cacheable, because the same URL answers differently to different people. */
export function fileResponse(file: DeliveredFile): NextResponse {
  return new NextResponse(Readable.toWeb(file.stream) as ReadableStream, {
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(file.size),
      "Cache-Control": file.immutable
        ? "private, max-age=86400"
        : "private, no-cache",
      "Content-Disposition": "inline",
    },
  });
}
