import { protectedHandler } from "@/server/http/handler";
import { deleteSubtitle } from "@/modules/media";

export const DELETE = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params }) => ({
    data: await deleteSubtitle(authz, params.id, params.language),
  }),
);
