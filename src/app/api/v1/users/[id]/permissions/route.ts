import { protectedHandler } from "@/server/http/handler";
import { explainPermissions } from "@/modules/authorization";

/** Every effective permission of a user and where it comes from (direct role, or a group's role). */
export const GET = protectedHandler(
  { permission: "USER_VIEW" },
  async ({ params }) => ({ data: await explainPermissions(params.id) }),
);
