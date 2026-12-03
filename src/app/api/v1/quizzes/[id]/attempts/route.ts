import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { startAttempt } from "@/modules/assessments";

/** Opens an attempt (or returns the open one) if the section's quiz is open for the signed-in person. */
export const POST = protectedHandler(
  { rateLimit: { bucket: "quiz", max: 20 } },
  async ({ user, params }) => {
    if (!z.string().uuid().safeParse(params.id).success)
      throw new NotFoundError();
    return {
      data: await startAttempt(await loadAuthorizedUser(user.id), params.id),
      status: 201,
    };
  },
);
