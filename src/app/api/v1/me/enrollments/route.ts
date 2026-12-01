import { protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { listMyEnrollments } from "@/modules/enrollment";

export const GET = protectedHandler({}, async ({ user }) => ({
  data: await listMyEnrollments(await loadAuthorizedUser(user.id)),
}));
