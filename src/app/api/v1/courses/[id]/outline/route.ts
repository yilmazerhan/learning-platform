import { protectedHandler } from "@/server/http/handler";
import {
  outlineSchema,
  reorderOutline,
  type OutlineInput,
} from "@/modules/catalog";

/** The whole outline in its new order; a stale client gets 409 rather than silently dropping content. */
export const PUT = protectedHandler<OutlineInput, undefined>(
  { schema: outlineSchema, permission: "COURSE_EDIT" },
  async ({ authz, params, input }) => ({
    data: await reorderOutline(authz, params.id, input),
  }),
);
