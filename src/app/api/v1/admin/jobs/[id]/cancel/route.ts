import { bigintParam } from "@/server/http/params";
import { cancelJob } from "@/modules/administration";
import { protectedHandler } from "@/server/http/handler";

export const POST = protectedHandler(
  { permission: "JOB_EDIT" },
  async ({ params, user }) => {
    const job = await cancelJob(bigintParam(params.id), user.id);
    return { data: job };
  },
);
