import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import {
  revokeCertificate,
  revokeSchema,
  type RevokeInput,
} from "@/modules/certificates";

export const POST = protectedHandler<RevokeInput, undefined>(
  { schema: revokeSchema, permission: "COURSE_MANAGE_ALL" },
  async ({ authz, params, input }) => {
    if (!z.string().uuid().safeParse(params.id).success)
      throw new NotFoundError();
    return { data: await revokeCertificate(authz, params.id, input.reason) };
  },
);
