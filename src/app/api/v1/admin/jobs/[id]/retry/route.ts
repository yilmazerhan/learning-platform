import { bigintParam } from "@/server/http/params";
import { retryJob } from "@/modules/administration";
import { protectedHandler } from "@/server/http/handler";

export const POST = protectedHandler(
  { permission: "JOB_EDIT" },
  async ({ params, user }) => {
    const job = await retryJob(bigintParam(params.id), user.id);
    return { data: job };
  },
);
