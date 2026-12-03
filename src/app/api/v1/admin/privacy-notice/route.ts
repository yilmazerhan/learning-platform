import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import { getNotice, updateNotice } from "@/modules/privacy";

const schema = z
  .object({
    text: z.string().trim().min(20).max(5000),
    newVersion: z.boolean(),
  })
  .strict();

export const GET = protectedHandler(
  { permission: "SETTINGS_VIEW" },
  async ({ user }) => ({
    data: await getNotice(user.id),
  }),
);

/** `newVersion: true` asks everyone to acknowledge the notice again. */
export const PUT = protectedHandler<z.infer<typeof schema>, undefined>(
  { schema, permission: "SETTINGS_EDIT" },
  async ({ authz, input }) => ({ data: await updateNotice(authz, input) }),
);
