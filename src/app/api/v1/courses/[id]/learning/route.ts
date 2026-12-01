import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { getLearning } from "@/modules/progress";

/** The learning screen's data, for a course the signed-in person is enrolled in. */
export const GET = protectedHandler({}, async ({ user, params }) => {
  if (!z.string().uuid().safeParse(params.id).success)
    throw new NotFoundError();
  return {
    data: await getLearning(await loadAuthorizedUser(user.id), params.id),
  };
});
