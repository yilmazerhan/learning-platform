import { protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { homeFeed } from "@/modules/enrollment";

export const GET = protectedHandler({}, async ({ user }) => ({
  data: await homeFeed(await loadAuthorizedUser(user.id)),
}));
