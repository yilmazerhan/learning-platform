import { protectedHandler } from "@/server/http/handler";
import { fileResponse } from "@/server/http/file-response";
import { loadAuthorizedUser } from "@/modules/authorization";
import { openPoster } from "@/modules/media";

export const GET = protectedHandler({}, async ({ user, params }) => ({
  raw: fileResponse(
    await openPoster(await loadAuthorizedUser(user.id), params.id),
  ),
}));
