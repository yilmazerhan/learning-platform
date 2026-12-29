import { protectedHandler } from "@/server/http/handler";
import { listCourseOptions } from "@/modules/catalog";

export const GET = protectedHandler(
  {
    permission: "COURSE_EDIT",
    rateLimit: { bucket: "course-options", max: 60 },
  },
  async () => ({ data: await listCourseOptions() }),
);
