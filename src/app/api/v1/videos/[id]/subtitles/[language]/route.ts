import { protectedHandler } from "@/server/http/handler";
import { fileResponse } from "@/server/http/file-response";
import { loadAuthorizedUser } from "@/modules/authorization";
import { deleteSubtitle, openSubtitle } from "@/modules/media";

export const GET = protectedHandler({}, async ({ user, params }) => ({
  raw: fileResponse(
    await openSubtitle(
      await loadAuthorizedUser(user.id),
      params.id,
      params.language,
    ),
  ),
}));

export const DELETE = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params }) => ({
    data: await deleteSubtitle(authz, params.id, params.language),
  }),
);
