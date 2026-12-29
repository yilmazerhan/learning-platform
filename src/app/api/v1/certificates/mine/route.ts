import { protectedHandler } from "@/server/http/handler";
import { loadAuthorizedUser } from "@/modules/authorization";
import { listMyCertificates } from "@/modules/certificates";

export const GET = protectedHandler({}, async ({ user }) => ({
  data: await listMyCertificates(await loadAuthorizedUser(user.id)),
}));
