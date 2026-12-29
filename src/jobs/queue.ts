/**
 * The PostgreSQL-backed job queue's claim/run mechanics — ARCHITECTURE.md
 * §7. This file only knows the generic lifecycle
 * (`PENDING -> RUNNING -> SUCCEEDED | FAILED -> PENDING | DEAD`); each
 * module registers handlers for the job types it owns (e.g.
 * `modules/attachments/jobs.ts` for `TEMP_FILE_CLEANUP` and
 * `ORPHAN_ATTACHMENT_CLEANUP`).
 */
import {
  Prisma,
  type BackgroundJob,
  type JobType,
} from "@/generated/prisma/client";
import { config } from "@/server/config";
import { prisma } from "@/server/db";
import { workerLogger as logger } from "@/server/logger";

/** Handed to every handler. Long jobs call `heartbeat()` so a healthy worker is never mistaken for a crashed one. */
export interface JobContext {
  jobId: bigint;
  heartbeat(): Promise<void>;
}

export type JobHandler = (payload: unknown, ctx: JobContext) => Promise<void>;

/** Which job types a worker loop may claim; the media loop takes only video work, the general loop everything else. */
export interface ClaimScope {
  types?: JobType[];
  excludeTypes?: JobType[];
}

const handlers = new Map<JobType, JobHandler>();

export function registerJobHandler(type: JobType, handler: JobHandler): void {
  handlers.set(type, handler);
}

/** `SELECT ... FOR UPDATE SKIP LOCKED` — safe for multiple concurrent workers. */
export async function claimNextJob(
  workerId: string,
  scope: ClaimScope = {},
): Promise<BackgroundJob | null> {
  const only = scope.types?.length
    ? Prisma.sql`AND type = ANY(${scope.types}::"JobType"[])`
    : Prisma.empty;
  const except = scope.excludeTypes?.length
    ? Prisma.sql`AND NOT (type = ANY(${scope.excludeTypes}::"JobType"[]))`
    : Prisma.empty;
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: bigint; startedAt: Date | null }[]>`
      SELECT id, "startedAt" FROM "BackgroundJob"
      WHERE status = 'PENDING'::"JobStatus" AND "scheduledAt" <= now()
      ${only} ${except}
      ORDER BY priority, "scheduledAt"
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    `;
    const claimed = rows[0];
    if (!claimed) return null;

    const now = new Date();
    return tx.backgroundJob.update({
      where: { id: claimed.id },
      data: {
        status: "RUNNING",
        lockedBy: workerId,
        lockedAt: now,
        attempts: { increment: 1 },
        ...(claimed.startedAt ? {} : { startedAt: now }),
      },
    });
  });
}

/** Exponential backoff, capped at an hour. Most job types share one 30s base; EMAIL_SEND uses CONFIGURATION.md's own EMAIL_RETRY_BASE_SECONDS instead. */
function backoffSeconds(type: JobType, attempts: number): number {
  const base = type === "EMAIL_SEND" ? config.EMAIL_RETRY_BASE_SECONDS : 30;
  return Math.min(2 ** attempts * base, 3600);
}

export async function runClaimedJob(job: BackgroundJob): Promise<void> {
  const handler = handlers.get(job.type);
  if (!handler) {
    logger.error(
      { jobId: job.id.toString(), type: job.type },
      "no handler registered",
    );
    await prisma.backgroundJob.update({
      where: { id: job.id },
      data: {
        status: "DEAD",
        lastError: "No handler registered for this job type.",
      },
    });
    return;
  }

  const ctx: JobContext = {
    jobId: job.id,
    heartbeat: async () => {
      await prisma.backgroundJob.updateMany({
        where: { id: job.id, status: "RUNNING" },
        data: { lockedAt: new Date() },
      });
    },
  };

  try {
    await handler(job.payload, ctx);
    await prisma.backgroundJob.update({
      where: { id: job.id },
      data: { status: "SUCCEEDED", completedAt: new Date() },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(
      { jobId: job.id.toString(), type: job.type, err },
      "job failed",
    );
    if (job.attempts >= job.maxAttempts) {
      await prisma.backgroundJob.update({
        where: { id: job.id },
        data: { status: "DEAD", lastError: message },
      });
      return;
    }
    await prisma.backgroundJob.update({
      where: { id: job.id },
      data: {
        status: "PENDING",
        lastError: message,
        scheduledAt: new Date(
          Date.now() + backoffSeconds(job.type, job.attempts) * 1000,
        ),
      },
    });
  }
}

/**
 * A crashed worker's `RUNNING` jobs are reclaimed once their lock goes stale.
 * A job that has already used all its attempts (it keeps killing the worker)
 * is marked DEAD instead of being run forever.
 */
export async function reclaimStaleJobs(): Promise<number> {
  const staleBefore = new Date(
    Date.now() - config.JOB_STALE_AFTER_SECONDS * 1000,
  );
  const dead = await prisma.$executeRaw`
    UPDATE "BackgroundJob"
    SET status = 'DEAD'::"JobStatus",
        "lastError" = 'Worker stopped while running this job; no attempts left.',
        "updatedAt" = now()
    WHERE status = 'RUNNING'::"JobStatus" AND "lockedAt" < ${staleBefore}
      AND attempts >= "maxAttempts"`;
  const result = await prisma.backgroundJob.updateMany({
    where: { status: "RUNNING", lockedAt: { lt: staleBefore } },
    data: { status: "PENDING" },
  });
  return result.count + dead;
}

/** One poll cycle: reclaim stale locks, then claim and run jobs up to `WORKER_CONCURRENCY`. */
export async function pollOnce(
  workerId: string,
  scope: ClaimScope = {},
): Promise<number> {
  await reclaimStaleJobs();
  let ran = 0;
  for (let i = 0; i < config.WORKER_CONCURRENCY; i++) {
    const job = await claimNextJob(workerId, scope);
    if (!job) break;
    await runClaimedJob(job);
    ran++;
  }
  return ran;
}

/**
 * Starts as many jobs of `scope` as `limit` allows beyond those already
 * running and returns immediately; each finishes in the background. Used by
 * the media loop, whose jobs take minutes and must not block the general
 * loop (e-mail, directory sync, cleanup) or each other beyond the limit.
 */
export async function startJobs(
  workerId: string,
  scope: ClaimScope,
  limit: number,
  active: { count: number },
): Promise<void> {
  while (active.count < limit) {
    const job = await claimNextJob(workerId, scope);
    if (!job) return;
    active.count++;
    void runClaimedJob(job).finally(() => {
      active.count--;
    });
  }
}

/** ARCHITECTURE.md §9's `/api/ready` worker-heartbeat check — proof the poll loop is actually reaching the database, not just that the process started. */
export async function recordHeartbeat(): Promise<void> {
  await prisma.systemSetting.update({
    where: { key: "system.worker.lastHeartbeatAt" },
    data: { value: new Date().toISOString() },
  });
}
