import { bigintParam } from "@/server/http/params";
import { getJob } from "@/modules/administration";
import { protectedHandler } from "@/server/http/handler";

export const GET = protectedHandler(
  { permission: "JOB_EDIT" },
  async ({ params }) => {
    const job = await getJob(bigintParam(params.id));
    return { data: job };
  },
);
