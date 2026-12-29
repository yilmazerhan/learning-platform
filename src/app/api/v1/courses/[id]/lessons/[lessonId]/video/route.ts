import { protectedHandler } from "@/server/http/handler";
import { removeLessonVideo } from "@/modules/catalog";

/** Detaches the lesson's video; the files are swept by the cleanup job after a grace period. */
export const DELETE = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params }) => ({
    data: await removeLessonVideo(authz, params.id, params.lessonId),
  }),
);
