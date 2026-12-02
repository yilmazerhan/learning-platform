import { registerJobHandler } from "@/jobs/queue";
import { createLogger } from "@/server/logger";
import { runRetention } from "./retention";

registerJobHandler("RETENTION_CLEANUP", async () => {
  createLogger("worker").info(await runRetention(), "retention run finished");
});
