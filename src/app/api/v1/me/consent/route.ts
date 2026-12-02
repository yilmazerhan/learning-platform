import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import { acceptNotice, getNotice } from "@/modules/privacy";

export const GET = protectedHandler(
  { allowWithoutConsent: true, allowPasswordChangePending: true },
  async ({ user }) => ({
    data: await getNotice(user.id),
  }),
);

const schema = z.object({ version: z.number().int().min(1) }).strict();

/** The signed-in person acknowledges the current notice. */
export const POST = protectedHandler<z.infer<typeof schema>, undefined>(
  { schema, allowWithoutConsent: true, allowPasswordChangePending: true },
  async ({ user, input }) => ({
    data: await acceptNotice(user.id, input.version),
  }),
);
