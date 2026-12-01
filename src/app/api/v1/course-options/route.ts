import { protectedHandler } from "@/server/http/handler";
import { listCourseOptions } from "@/modules/catalog";

export const GET = protectedHandler(
  { permission: "COURSE_EDIT" },
  async () => ({ data: await listCourseOptions() }),
);
