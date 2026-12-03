import { protectedHandler } from "@/server/http/handler";
import { courseDeletionImpact } from "@/modules/catalog";

/** What a permanent deletion would remove, for the confirmation dialog. */
export const GET = protectedHandler(
  { permission: "COURSE_DELETE" },
  async ({ authz, params }) => ({
    data: await courseDeletionImpact(authz, params.id),
  }),
);
