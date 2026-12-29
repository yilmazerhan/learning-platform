import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { getOpenAttempt } from "@/modules/assessments";

/** Resumes the person's own open attempt. */
export const GET = protectedHandler({}, async ({ user, params }) => {
  if (!z.string().uuid().safeParse(params.id).success)
    throw new NotFoundError();
  return {
    data: await getOpenAttempt(await loadAuthorizedUser(user.id), params.id),
  };
});
