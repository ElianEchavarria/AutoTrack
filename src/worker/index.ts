import "./load-env";
import { randomUUID } from "node:crypto";
import { DelayedError, Queue, UnrecoverableError, Worker, type Job } from "bullmq";
import { missingWorkerEnv } from "./config";
import { startHealthServer } from "./health";
import { runMaintenance, SCHEDULES } from "./maintenance";
import { env } from "@/lib/env";
import { prisma } from "@/server/db";
import { sendDigest } from "@/server/digest/digest";
import { GmailAuthError } from "@/server/gmail";
import { errorFields, log } from "@/server/logger";
import { MailerError } from "@/server/notify/mailer";
import { runBackfill } from "@/server/pipeline/backfill";
import { runIncrementalSync } from "@/server/pipeline/sync";
import { closeRedisClient, createRedisClient, isRedisConnectionError } from "@/server/queue/connection";
import {
  QUEUE_NAMES,
  type BackfillJobData,
  type MaintenanceJobName,
  type NotificationJobData,
  type SyncJobData,
} from "@/server/queue/queues";
import { markReminderFailed, sendReminder } from "@/server/reminders/send";

/**
 * Background worker: a separate long-lived process (never a serverless function), so
 * multi-minute jobs, Gmail rate-limit backoff and schedules are fine.
 *
 *   gmail-backfill  90-day scan on connect / re-scan
 *   gmail-sync      incremental sync from the stored historyId (push + poll)
 *   notifications   reminder and weekly digest emails
 *   maintenance     scheduled sweeps that enqueue the jobs above
 */
// Refuse to start half-configured: otherwise every job fails with the same config error.
const missing = missingWorkerEnv();
if (missing.length > 0) {
  log.error("worker.misconfigured", { missing, hint: "Set these in .env (see .env.example), then restart the worker." });
  process.exit(1);
}

// BullMQ doesn't close clients it was handed, so we keep a reference for shutdown.
const redis = createRedisClient("worker");
const health = startHealthServer(redis);
if (env.isProduction && !env.RESEND_API_KEY) {
  log.warn("worker.email_disabled", { hint: "Set RESEND_API_KEY: reminder and digest jobs fail without it in production." });
}
const isFinalAttempt = (job: Job | undefined, err: Error) =>
  err instanceof UnrecoverableError || (!!job && job.attemptsMade >= (job.opts.attempts ?? 1));

// ---------------------------------------------------------------------------
// Backfill
// ---------------------------------------------------------------------------

const backfillWorker = new Worker<BackfillJobData>(
  QUEUE_NAMES.gmailBackfill,
  async (job) => {
    try {
      return await runBackfill(job.data.userId, {
        onProgress: (processed, total) => job.updateProgress({ processed, total }),
      });
    } catch (err) {
      // A revoked grant won't fix itself on retry; the UI asks the user to sign in again.
      if (err instanceof GmailAuthError) throw new UnrecoverableError(err.message);
      throw err;
    }
  },
  {
    connection: redis,
    concurrency: 2, // users in parallel; each backfill already fans out Gmail calls
    lockDuration: 5 * 60_000, // a backfill takes minutes; renew the job lock well within that
  },
);
backfillWorker.on("failed", (job, err) => {
  if (!job || !isFinalAttempt(job, err)) return;
  // Make sure the UI shows an error, whatever stage failed.
  void prisma.gmailSync
    .updateMany({
      where: { userId: job.data.userId, status: { in: ["QUEUED", "BACKFILLING"] } },
      data: { status: "ERROR", lastError: "Sync failed. Use Re-scan in Settings to try again." },
    })
    .catch((e) => log.error("job.failed_status_update", errorFields(e)));
});

// ---------------------------------------------------------------------------
// Incremental sync: one at a time per user
// ---------------------------------------------------------------------------

/** Short, and renewed while the sync runs: a gap re-scan can take far longer than any fixed expiry. */
const SYNC_LOCK_MS = 2 * 60_000;
const RENEW_LOCK = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE_LOCK = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

const syncWorker = new Worker<SyncJobData>(
  QUEUE_NAMES.gmailSync,
  async (job, token) => {
    const { userId } = job.data;
    // Two notifications for one mailbox must not sync concurrently (they'd read the same
    // history twice). The loser waits a few seconds and then usually finds nothing new.
    const lockKey = `autotrack:sync-lock:${userId}`;
    const lockValue = randomUUID();
    if ((await redis.set(lockKey, lockValue, "PX", SYNC_LOCK_MS, "NX")) !== "OK") {
      await job.moveToDelayed(Date.now() + 5_000, token);
      throw new DelayedError();
    }
    const renewal = setInterval(() => {
      redis.eval(RENEW_LOCK, 1, lockKey, lockValue, SYNC_LOCK_MS).catch(() => undefined);
    }, SYNC_LOCK_MS / 4);
    try {
      // attemptsMade counts finished attempts, so this one is the last when it would reach the limit.
      const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      const result = await runIncrementalSync(userId, undefined, { finalAttempt });
      return result.status === "synced" ? { mode: result.mode, found: result.found } : result;
    } catch (err) {
      if (err instanceof GmailAuthError) throw new UnrecoverableError(err.message);
      throw err;
    } finally {
      clearInterval(renewal);
      await redis.eval(RELEASE_LOCK, 1, lockKey, lockValue).catch(() => undefined);
    }
  },
  { connection: redis, concurrency: 4 },
);

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

const notificationWorker = new Worker<NotificationJobData>(
  QUEUE_NAMES.notifications,
  async (job) => {
    try {
      const data = job.data;
      return data.kind === "reminder" ? await sendReminder(data.reminderId) : await sendDigest(data.userId, data.week);
    } catch (err) {
      // A rejected sender or address won't be accepted on retry.
      if (err instanceof MailerError && !err.retryable) throw new UnrecoverableError(err.message);
      throw err;
    }
  },
  { connection: redis, concurrency: 4 },
);
notificationWorker.on("failed", (job, err) => {
  if (job?.data.kind === "reminder" && isFinalAttempt(job, err)) {
    void markReminderFailed(job.data.reminderId).catch((e) => log.error("reminder.mark_failed", errorFields(e)));
  }
});

// ---------------------------------------------------------------------------
// Maintenance schedules
// ---------------------------------------------------------------------------

const maintenanceWorker = new Worker<unknown, unknown, MaintenanceJobName>(
  QUEUE_NAMES.maintenance,
  async (job) => runMaintenance(job.name),
  { connection: redis, concurrency: 1 },
);

const maintenanceQueue = new Queue(QUEUE_NAMES.maintenance, { connection: redis });
maintenanceQueue.on("error", (err) => {
  if (!isRedisConnectionError(err)) log.error("queue.error", { queue: QUEUE_NAMES.maintenance, ...errorFields(err) });
});

async function registerSchedules() {
  // Idempotent: upserting replaces the previous schedule (e.g. after SYNC_POLL_MINUTES changes).
  for (const [name, every] of Object.entries(SCHEDULES) as [MaintenanceJobName, () => number][]) {
    await maintenanceQueue.upsertJobScheduler(name, { every: every() }, { name, opts: { removeOnComplete: true, removeOnFail: 100 } });
  }
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

const workers = [backfillWorker, syncWorker, notificationWorker, maintenanceWorker];
for (const w of workers) {
  w.on("failed", (job, err) => {
    if (err instanceof DelayedError) return;
    log.error("job.failed", { queue: w.name, jobId: job?.id, name: job?.name, attempts: job?.attemptsMade, ...errorFields(err) });
  });
  w.on("error", (err) => {
    if (!isRedisConnectionError(err)) log.error("worker.error", { queue: w.name, ...errorFields(err) });
  });
}
backfillWorker.on("completed", (job) => log.info("job.completed", { queue: job.queueName, jobId: job.id }));
notificationWorker.on("completed", (job, result) => log.info("job.completed", { queue: job.queueName, jobId: job.id, result }));

registerSchedules()
  .then(() =>
    log.info("worker.started", {
      queues: Object.values(QUEUE_NAMES),
      push: env.GMAIL_PUBSUB_TOPIC ? "pubsub" : "off",
      pollMinutes: env.SYNC_POLL_MINUTES,
      email: env.RESEND_API_KEY ? "resend" : "outbox",
    }),
  )
  .catch((err) => log.error("worker.schedule_failed", errorFields(err)));

async function shutdown(signal: string) {
  log.info("worker.stopping", { signal });
  // close() waits for in-flight jobs to finish; idempotent processing makes a hard kill safe too.
  await Promise.allSettled(workers.map((w) => w.close()));
  await maintenanceQueue.close().catch(() => undefined);
  health?.close();
  await Promise.allSettled([closeRedisClient(redis), prisma.$disconnect()]);
  process.exit(0);
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
