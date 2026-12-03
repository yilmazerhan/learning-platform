import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import { runDirectorySync } from "@/modules/directory";

const schema = z.object({ dryRun: z.boolean() }).strict();

/** `dryRun: true` previews exactly what a real run would change, then rolls back. */
export const POST = protectedHandler<z.infer<typeof schema>, undefined>(
  { schema, permission: "DIRECTORY_EDIT" },
  async ({ input, user }) => ({
    data: await runDirectorySync({
      dryRun: input.dryRun,
      trigger: "manual",
      actorId: user.id,
    }),
  }),
);
