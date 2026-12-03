/**
 * Background worker entry point (`npm run worker`). Independent OS
 * process from the web app; polls the PostgreSQL-backed job queue and
 * runs the local scheduler. See ARCHITECTURE.md §7.
 *
 * Each module that owns a job type registers its handler(s) by side
 * effect — imported here so `queue.ts`'s handler map is populated before
 * the first poll. More modules (email, SLA, retention, ...) add their own
 * import as later phases give them a job type.
 */
import "@/modules/email/jobs";
import "@/modules/directory/jobs";
import "@/modules/media/jobs";
import "@/modules/enrollment/jobs";
import "@/modules/certificates/jobs";
import "@/modules/privacy/jobs";
import "@/modules/auth/session/jobs";
import { config } from "@/server/config";
import { killAllMedia } from "@/modules/media";
import { workerLogger } from "@/server/logger";
import {
  pollOnce,
  reclaimStaleJobs,
  recordHeartbeat,
  startJobs,
} from "./queue";
import { evaluateSchedules } from "./scheduler";

let stopping = false;

/** Video transcoding runs in its own loop with its own concurrency limit (TRANSCODE_CONCURRENCY). */
const MEDIA_TYPES = ["VIDEO_TRANSCODE" as const];
const activeTranscodes = { count: 0 };
let generalBusy = false;

async function mediaTick() {
  if (stopping) return;
  try {
    await reclaimStaleJobs();
    await startJobs(
      config.WORKER_ID,
      { types: MEDIA_TYPES },
      config.TRANSCODE_CONCURRENCY,
      activeTranscodes,
    );
  } catch (err) {
    workerLogger.error({ err }, "media poll failed");
  }
}

async function tick() {
  if (stopping || generalBusy) return;
  generalBusy = true;
  try {
    const ran = await pollOnce(config.WORKER_ID, { excludeTypes: MEDIA_TYPES });
    if (ran > 0) {
      workerLogger.info({ workerId: config.WORKER_ID, ran }, "processed jobs");
    }
    await recordHeartbeat();
  } catch (err) {
    workerLogger.error({ err }, "poll cycle failed");
  } finally {
    generalBusy = false;
  }
}

async function schedulerTick() {
  if (stopping) return;
  try {
    await evaluateSchedules();
  } catch (err) {
    workerLogger.error({ err }, "scheduler tick failed");
  }
}

function main() {
  workerLogger.info(
    {
      workerId: config.WORKER_ID,
      pollIntervalMs: config.WORKER_POLL_INTERVAL_MS,
      schedulerEnabled: config.SCHEDULER_ENABLED,
    },
    "worker started",
  );

  const interval = setInterval(() => {
    void tick();
  }, config.WORKER_POLL_INTERVAL_MS);

  const mediaInterval = setInterval(() => {
    void mediaTick();
  }, config.WORKER_POLL_INTERVAL_MS);

  const schedulerInterval = config.SCHEDULER_ENABLED
    ? setInterval(() => {
        void schedulerTick();
      }, config.SCHEDULER_TICK_SECONDS * 1000)
    : null;

  const shutdown = (signal: string) => {
    workerLogger.info({ signal }, "worker shutting down");
    stopping = true;
    clearInterval(interval);
    clearInterval(mediaInterval);
    killAllMedia();
    if (schedulerInterval) clearInterval(schedulerInterval);
    process.exit(0);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main();
