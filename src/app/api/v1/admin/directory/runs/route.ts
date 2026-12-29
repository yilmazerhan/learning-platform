import { protectedHandler } from "@/server/http/handler";
import { listSyncRuns } from "@/modules/directory";

export const GET = protectedHandler(
  { permission: "DIRECTORY_VIEW" },
  async () => ({ data: await listSyncRuns(20) }),
);
