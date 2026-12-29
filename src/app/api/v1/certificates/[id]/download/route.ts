import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { openCertificate } from "@/modules/certificates";

/** The PDF, for its owner only. */
export const GET = protectedHandler({}, async ({ user, params }) => {
  if (!z.string().uuid().safeParse(params.id).success)
    throw new NotFoundError();
  const file = await openCertificate(
    await loadAuthorizedUser(user.id),
    params.id,
  );
  return {
    raw: new NextResponse(Readable.toWeb(file.stream) as ReadableStream, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(file.size),
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "private, no-store",
      },
    }),
  };
});
