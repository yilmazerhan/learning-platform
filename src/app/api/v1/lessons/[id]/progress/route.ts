import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import {
  recordWatch,
  watchSignalSchema,
  type WatchSignalInput,
} from "@/modules/progress";

/**
 * The player's report of what it has played. The person is the session's;
 * the body carries only time ranges (anything else is rejected as unknown).
 */
export const POST = protectedHandler<WatchSignalInput, undefined>(
  { schema: watchSignalSchema, rateLimit: { bucket: "watch", max: 90 } },
  async ({ user, params, input }) => {
    if (!z.string().uuid().safeParse(params.id).success)
      throw new NotFoundError();
    return {
      data: await recordWatch(
        await loadAuthorizedUser(user.id),
        params.id,
        input,
      ),
    };
  },
);
