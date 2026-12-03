import { z } from "zod";
import { NotFoundError, protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { getCatalogCourse } from "@/modules/catalog";

export const GET = protectedHandler({}, async ({ user, params }) => {
  if (!z.string().uuid().safeParse(params.id).success)
    throw new NotFoundError();
  return {
    data: await getCatalogCourse(await loadAuthorizedUser(user.id), params.id),
  };
});
