import { protectedHandler } from "@/server/http/handler";
import { openDraftVersion } from "@/modules/catalog";

/** Opens a new draft from the live version. */
export const POST = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params }) => ({
    data: await openDraftVersion(authz, params.id),
    status: 201,
  }),
);
