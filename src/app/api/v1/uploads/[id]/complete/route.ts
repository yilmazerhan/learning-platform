import { protectedHandler } from "@/server/http/handler";
import { completeUpload } from "@/modules/media";

/** Validates the assembled file and queues the transcode. Safe to repeat. */
export const POST = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params }) => ({
    data: await completeUpload(authz, params.id),
  }),
);
