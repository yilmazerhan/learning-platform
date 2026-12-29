import { z } from "zod";
import { protectedHandler } from "@/server/http/handler";
import { jsonError } from "@/server/http/envelope";
import { localizeForRequest } from "@/server/http/locale";
import {
  DirectoryPasswordRequiredError,
  directoryConnectionSchema,
  testDirectoryConnection,
} from "@/modules/directory";

const schema = z
  .object({ settings: directoryConnectionSchema.optional() })
  .strict();

/** Tests the form's unsaved values (or the stored ones) without writing anything but an audit entry. */
export const POST = protectedHandler<z.infer<typeof schema>, undefined>(
  { schema, permission: "DIRECTORY_EDIT" },
  async ({ input, user }) => {
    try {
      const result = await testDirectoryConnection(input.settings, user.id);
      return {
        data: { ...result, message: await localizeForRequest(result.message) },
      };
    } catch (error) {
      if (error instanceof DirectoryPasswordRequiredError) {
        return {
          raw: await jsonError(
            422,
            "VALIDATION_FAILED",
            "Some fields need attention.",
            [{ field: "settings.bindPassword", message: error.message }],
          ),
        };
      }
      throw error;
    }
  },
);
