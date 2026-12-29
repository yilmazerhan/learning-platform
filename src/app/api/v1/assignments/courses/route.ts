import { protectedHandler } from "@/server/http/handler";
import { listAssignableCourses } from "@/modules/enrollment";

export const GET = protectedHandler(
  { permission: "ENROLLMENT_ASSIGN" },
  async ({ authz }) => ({ data: await listAssignableCourses(authz) }),
);
