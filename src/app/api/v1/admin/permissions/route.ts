import { listPermissions } from "@/modules/administration";
import { protectedHandler } from "@/server/http/handler";

export const GET = protectedHandler({ permission: "ROLE_EDIT" }, async () => {
  return { data: listPermissions() };
});
