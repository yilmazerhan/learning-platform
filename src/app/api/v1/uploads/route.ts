import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import { createUploadSession } from "@/modules/media";

const schema = z
  .object({
    lessonId: z.string().uuid(),
    filename: z.string().min(1).max(300),
    sizeBytes: z.number().int().positive(),
  })
  .strict();

/** Opens a resumable upload for one lesson's video. */
export const POST = protectedHandler<z.infer<typeof schema>, undefined>(
  { schema, permission: "COURSE_EDIT" },
  async ({ authz, input }) => ({
    data: await createUploadSession(authz, input),
    status: 201,
  }),
);
