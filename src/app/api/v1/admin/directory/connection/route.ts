import { protectedHandler } from "@/server/http/handler";
import {
  directoryConnectionSchema,
  getDirectoryConnection,
  updateDirectoryConnection,
  type DirectoryConnectionInput,
} from "@/modules/directory";

/** The bind password is never returned; `hasBindPassword` says whether one is stored. */
export const GET = protectedHandler(
  { permission: "DIRECTORY_VIEW" },
  async () => ({ data: await getDirectoryConnection() }),
);

export const PUT = protectedHandler<DirectoryConnectionInput, undefined>(
  { schema: directoryConnectionSchema, permission: "DIRECTORY_EDIT" },
  async ({ input, user }) => ({
    data: await updateDirectoryConnection(input, user.id),
  }),
);
