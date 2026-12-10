import "./load-env";
import { UnrecoverableError, Worker } from "bullmq";
import { missingWorkerEnv } from "./config";
import { prisma } from "@/server/db";
import { GmailAuthError } from "@/server/gmail";
import { errorFields, log } from "@/server/logger";
import { runBackfill } from "@/server/pipeline/backfill";
import { closeRedisClient, createRedisClient, isRedisConnectionError } from "@/server/queue/connection";
import { QUEUE_NAMES, type BackfillJobData } from "@/server/queue/queues";

/**
 * Background worker: a separate long-lived process (never a serverless function),
 * so multi-minute jobs and Gmail rate-limit backoff are fine.
 * Phase 4 adds the push-notification, reminder and digest queues here.
 */
// Refuse to start half-configured: otherwise every job fails with the same config error.
const missing = missingWorkerEnv();
if (missing.length > 0) {
  log.error("worker.misconfigured", { missing, hint: "Set these in .env (see .env.example), then restart the worker." });
  process.exit(1);
}

// BullMQ doesn't close clients it was handed, so we keep a reference for shutdown.
const redis = createRedisClient("worker");

const backfillWorker = new Worker<BackfillJobData>(
  QUEUE_NAMES.gmailBackfill,
  async (job) => {
    try {
      const summary = await runBackfill(job.data.userId, {
        onProgress: (processed, total) => job.updateProgress({ processed, total }),
      });
      return summary;
    } catch (err) {
      // A revoked grant won't fix itself on retry; the UI asks the user to sign in again.
      if (err instanceof GmailAuthError) throw new UnrecoverableError(err.message);
      throw err;
    }
  },
  {
    connection: redis,
    concurrency: 2, // users in parallel; each backfill already fans out Gmail calls
    // A backfill can take minutes; renew the job lock well within that.
    lockDuration: 5 * 60_000,
  },
);

backfillWorker.on("completed", (job) => log.info("job.completed", { queue: job.queueName, jobId: job.id }));
backfillWorker.on("failed", (job, err) => {
  log.error("job.failed", { queue: job?.queueName, jobId: job?.id, attempts: job?.attemptsMade, ...errorFields(err) });
  // Last attempt (or unrecoverable): make sure the UI shows an error, whatever stage failed.
  const final = err instanceof UnrecoverableError || (job && job.attemptsMade >= (job.opts.attempts ?? 1));
  if (job && final) {
    void prisma.gmailSync
      .updateMany({
        where: { userId: job.data.userId, status: { in: ["QUEUED", "BACKFILLING"] } },
        data: { status: "ERROR", lastError: "Sync failed. Use Re-scan in Settings to try again." },
      })
      .catch((e) => log.error("job.failed_status_update", errorFields(e)));
  }
});
backfillWorker.on("error", (err) => {
  if (!isRedisConnectionError(err)) log.error("worker.error", errorFields(err));
});

log.info("worker.started", { queues: Object.values(QUEUE_NAMES) });

async function shutdown(signal: string) {
  log.info("worker.stopping", { signal });
  // close() waits for in-flight jobs to finish; idempotent processing makes a hard kill safe too.
  await backfillWorker.close();
  await Promise.allSettled([closeRedisClient(redis), prisma.$disconnect()]);
  process.exit(0);
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
