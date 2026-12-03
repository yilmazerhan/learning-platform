/** Runs every queued transcode job once, in-process — the e2e server has no worker. */
import "@/modules/media/jobs";
import "@/modules/certificates/jobs";
import { claimNextJob, runClaimedJob } from "@/jobs/queue";
import { prisma } from "@/server/db";

(async () => {
  for (;;) {
    const job = await claimNextJob("e2e", {
      types: ["VIDEO_TRANSCODE", "CERTIFICATE_RENDER"],
    });
    if (!job) break;
    await runClaimedJob(job);
  }
  await prisma.$disconnect();
})();
