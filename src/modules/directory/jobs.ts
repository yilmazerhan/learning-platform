/** `DIRECTORY_SYNC` job handler — the scheduled half of the directory sync. */
import { registerJobHandler } from "@/jobs/queue";
import { isDirectoryEnabled, runDirectorySync } from "./service";

registerJobHandler("DIRECTORY_SYNC", async () => {
  if (!(await isDirectoryEnabled())) return;
  await runDirectorySync({ dryRun: false, trigger: "schedule" });
});
