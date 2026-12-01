import { protectedHandler } from "@/server/http/handler";
import { getVideoForEditor } from "@/modules/media";

/** Processing state for the course builder (polled while a video is being prepared). */
export const GET = protectedHandler(
  { permission: "COURSE_VIEW" },
  async ({ authz, params }) => ({
    data: await getVideoForEditor(authz, params.id),
  }),
);
