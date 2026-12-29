import { protectedHandler } from "@/server/http/handler";
import { removeInstructor } from "@/modules/catalog";

export const DELETE = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params }) => ({
    data: await removeInstructor(authz, params.id, params.userId),
  }),
);
