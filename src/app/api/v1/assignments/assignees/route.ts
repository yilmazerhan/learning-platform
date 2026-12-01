import { protectedHandler } from "@/server/http/handler";
import { searchAssignees } from "@/modules/enrollment";

/** `?q=` (2+ characters): people and groups to assign to. */
export const GET = protectedHandler(
  { permission: "ENROLLMENT_ASSIGN" },
  async ({ authz, request }) => ({
    data: await searchAssignees(
      authz,
      request.nextUrl.searchParams.get("q") ?? "",
    ),
  }),
);
