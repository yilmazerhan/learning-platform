import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { enroll } from "@/modules/enrollment";

/** The signed-in person joins a course they can see. The person is the session's, never the body's. */
export const POST = protectedHandler({}, async ({ user, params }) => {
  if (!z.string().uuid().safeParse(params.id).success)
    throw new NotFoundError();
  return {
    data: await enroll(await loadAuthorizedUser(user.id), params.id),
    status: 201,
  };
});
