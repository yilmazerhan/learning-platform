import { getSystemMetrics } from "@/modules/administration";
import { protectedHandler } from "@/server/http/handler";

/** CPU, memory, disk and database size of the machine, for the System tab. */
export const GET = protectedHandler(
  { permission: "SETTINGS_VIEW" },
  async () => ({ data: await getSystemMetrics() }),
);
