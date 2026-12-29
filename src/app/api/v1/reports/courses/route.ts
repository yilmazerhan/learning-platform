import { protectedHandler } from "@/server/http/handler";
import { reportCourseOptions } from "@/modules/reports";

export const GET = protectedHandler(
  { permission: "REPORT_VIEW" },
  async ({ authz }) => ({
    data: await reportCourseOptions(authz),
  }),
);
