import { Queue, type JobsOptions } from "bullmq";
import type { Redis } from "ioredis";
import { prisma } from "@/server/db";
import { closeRedisClient, createRedisClient, isRedisConnectionError, withTimeout } from "./connection";
import { errorFields, log } from "@/server/logger";

export const QUEUE_NAMES = {
  gmailBackfill: "gmail-backfill",
  /** Incremental sync from the stored historyId (push notifications and the poll sweep). */
  gmailSync: "gmail-sync",
  /** Outgoing email: reminders and weekly digests. */
  notifications: "notifications",
  /** Scheduled sweeps that fan out into the queues above. */
  maintenance: "maintenance",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export interface BackfillJobData {
  userId: string;
}
export interface SyncJobData {
  userId: string;
  /** What triggered it, for logs: a notification's historyId, or the poll sweep. */
  trigger: string;
}
export type NotificationJobData = { kind: "reminder"; reminderId: string } | { kind: "digest"; userId: string; week: string };
export type MaintenanceJobName = "sync-sweep" | "watch-renewal" | "reminder-dispatch" | "digest-sweep";

const DEFAULT_JOB_OPTIONS: Record<QueueName, JobsOptions> = {
  "gmail-backfill": {
    attempts: 3,
    backoff: { type: "exponential", delay: 30_000 },
    // Completed jobs are removed so the deterministic jobId can be reused for a re-scan.
    removeOnComplete: true,
    removeOnFail: { age: 7 * 24 * 3600 },
  },
  "gmail-sync": {
    attempts: 5,
    backoff: { type: "exponential", delay: 15_000 },
    removeOnComplete: true,
    removeOnFail: { age: 24 * 3600, count: 1000 },
  },
  notifications: {
    attempts: 5,
    backoff: { type: "exponential", delay: 60_000 },
    removeOnComplete: true,
    removeOnFail: { age: 7 * 24 * 3600 },
  },
  maintenance: { attempts: 1, removeOnComplete: true, removeOnFail: { count: 100 } },
};

const globalForQueues = globalThis as unknown as { queues?: Map<QueueName, Queue>; producerRedis?: Redis };

function producerRedis(): Redis {
  globalForQueues.producerRedis ??= createRedisClient("producer");
  return globalForQueues.producerRedis;
}

export function getQueue<T = unknown>(name: QueueName): Queue<T> {
  globalForQueues.queues ??= new Map();
  let queue = globalForQueues.queues.get(name);
  if (!queue) {
    queue = new Queue(name, { connection: producerRedis(), defaultJobOptions: DEFAULT_JOB_OPTIONS[name] });
    // Without a listener BullMQ falls back to console.error on every reconnect attempt.
    queue.on("error", (err) => {
      if (!isRedisConnectionError(err)) log.error("queue.error", { queue: name, ...errorFields(err) });
    });
    globalForQueues.queues.set(name, queue);
  }
  return queue as Queue<T>;
}

export const backfillQueue = () => getQueue<BackfillJobData>(QUEUE_NAMES.gmailBackfill);

const PENDING_STATES = new Set(["waiting", "delayed", "active", "prioritized", "waiting-children"]);

/**
 * Add a job with a deterministic id, deduplicating only against *pending* jobs.
 * BullMQ silently ignores add() when a job with that id still exists, including a
 * failed one kept for inspection, so a finished job is cleared first; otherwise a retry
 * after an error would be a silent no-op. Returns false when a pending job already exists.
 */
async function addUnique<T>(queue: Queue<T>, name: string, data: T, jobId: string): Promise<boolean> {
  return withTimeout(
    (async () => {
      const existing = await queue.getJob(jobId);
      if (existing) {
        if (PENDING_STATES.has(await existing.getState())) return false;
        await existing.remove();
      }
      // BullMQ types the job name as a conditional type; the cast keeps this helper generic.
      await (queue as Queue).add(name, data, { jobId });
      return true;
    })(),
    5_000,
    `Enqueue ${queue.name}`,
  );
}

/**
 * Enqueue a 90-day scan. The jobId is derived from the user, so double-clicks, repeated
 * sign-ins or a sign-in during a running scan collapse into one job.
 */
export async function enqueueBackfill(userId: string): Promise<void> {
  await addUnique(backfillQueue(), "backfill", { userId }, `backfill-${userId}`);
  await prisma.gmailSync.upsert({
    where: { userId },
    create: { userId, status: "QUEUED" },
    update: { status: "QUEUED", lastError: null },
  });
}

/**
 * Enqueue an incremental sync. `key` makes delivery idempotent: Pub/Sub redelivering the
 * same notification (same historyId) maps to the same job. Different notifications are
 * different jobs; the worker runs one sync per user at a time, and a sync that finds
 * nothing new costs one history.list call.
 */
export async function enqueueSync(userId: string, key: string): Promise<boolean> {
  return addUnique(getQueue<SyncJobData>(QUEUE_NAMES.gmailSync), "sync", { userId, trigger: key }, `sync-${userId}-${key}`);
}

export async function enqueueReminder(reminderId: string): Promise<boolean> {
  return addUnique(
    getQueue<NotificationJobData>(QUEUE_NAMES.notifications),
    "reminder",
    { kind: "reminder", reminderId },
    `reminder-${reminderId}`,
  );
}

export async function enqueueDigest(userId: string, week: string): Promise<boolean> {
  return addUnique(
    getQueue<NotificationJobData>(QUEUE_NAMES.notifications),
    "digest",
    { kind: "digest", userId, week },
    `digest-${userId}-${week}`,
  );
}

/** For scripts and tests: BullMQ doesn't close a client it was handed, so we do. */
export async function closeQueues(): Promise<void> {
  for (const queue of globalForQueues.queues?.values() ?? []) await queue.close().catch(() => undefined);
  if (globalForQueues.producerRedis) await closeRedisClient(globalForQueues.producerRedis);
  globalForQueues.queues = undefined;
  globalForQueues.producerRedis = undefined;
}
