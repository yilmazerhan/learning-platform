import type { NextRequest } from "next/server";
import { protectedHandler } from "@/server/http/handler";
import { fileResponse } from "@/server/http/file-response";
import { safeDecodeURIComponent } from "@/server/http/params";
import { loadAuthorizedUser } from "@/modules/authorization";
import { openHlsFile } from "@/modules/media";

/** Master playlist, variant playlists and segments. Authorized on every request. */
const handler = protectedHandler({}, async ({ user, params }) => {
  const authz = await loadAuthorizedUser(user.id);
  return {
    raw: fileResponse(await openHlsFile(authz, params.id, params.path)),
  };
});

// A catch-all segment is an array; the shared wrapper takes plain strings.
export function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string; path: string[] }> },
) {
  return handler(request, {
    params: context.params.then((p) => ({
      id: p.id,
      path: p.path.map(safeDecodeURIComponent).join("/"),
    })),
  });
}
