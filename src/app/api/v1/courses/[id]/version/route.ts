import { protectedHandler } from "@/server/http/handler";
import {
  updateVersion,
  updateVersionSchema,
  type UpdateVersionInput,
} from "@/modules/catalog";

export const PATCH = protectedHandler<UpdateVersionInput, undefined>(
  { schema: updateVersionSchema, permission: "COURSE_EDIT" },
  async ({ authz, params, input }) => ({
    data: await updateVersion(authz, params.id, input),
  }),
);
