import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import {
  directoryConnectionSchema,
  testDirectoryConnection,
} from "@/modules/directory";

const schema = z
  .object({ settings: directoryConnectionSchema.optional() })
  .strict();

/** Tests the form's unsaved values (or the stored ones) without writing anything. */
export const POST = protectedHandler<z.infer<typeof schema>, undefined>(
  { schema, permission: "DIRECTORY_EDIT" },
  async ({ input }) => ({
    data: await testDirectoryConnection(input.settings),
  }),
);
