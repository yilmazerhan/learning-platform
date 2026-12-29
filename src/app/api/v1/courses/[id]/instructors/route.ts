import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import { addInstructor, instructorSchema } from "@/modules/catalog";

export const POST = protectedHandler<
  z.infer<typeof instructorSchema>,
  undefined
>(
  { schema: instructorSchema, permission: "COURSE_EDIT" },
  async ({ authz, params, input }) => ({
    data: await addInstructor(authz, params.id, input.userId),
    status: 201,
  }),
);
