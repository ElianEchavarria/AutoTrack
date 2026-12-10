import { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { prisma } from "@/server/db";
import { closeRedisClient, createRedisClient, isRedisConnectionError, withTimeout } from "./connection";
import { errorFields, log } from "@/server/logger";

export const QUEUE_NAMES = {
  gmailBackfill: "gmail-backfill",
} as const;

export interface BackfillJobData {
  userId: string;
}

const globalForQueues = globalThis as unknown as { backfillQueue?: Queue<BackfillJobData>; producerRedis?: Redis };

function producerRedis(): Redis {
  globalForQueues.producerRedis ??= createRedisClient("producer");
  return globalForQueues.producerRedis;
}

export function backfillQueue(): Queue<BackfillJobData> {
  globalForQueues.backfillQueue ??= new Queue<BackfillJobData>(QUEUE_NAMES.gmailBackfill, {
    connection: producerRedis(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 30_000 },
      // Completed jobs are removed so the deterministic jobId can be reused for a re-scan.
      removeOnComplete: true,
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  });
  // Without a listener BullMQ falls back to console.error on every reconnect attempt.
  globalForQueues.backfillQueue.on("error", (err) => {
    if (!isRedisConnectionError(err)) log.error("queue.error", errorFields(err));
  });
  return globalForQueues.backfillQueue;
}

const PENDING_STATES = new Set(["waiting", "delayed", "active", "prioritized", "waiting-children"]);

/**
 * Enqueue a 90-day scan. The jobId is derived from the user, so double-clicks, repeated
 * sign-ins or a sign-in during a running scan collapse into one job.
 *
 * BullMQ silently ignores add() when a job with that id still exists, including a
 * *failed* one we keep for inspection. So dedupe only against pending jobs, and clear a
 * finished one first; otherwise a re-scan after an error would be a silent no-op.
 */
export async function enqueueBackfill(userId: string): Promise<void> {
  const queue = backfillQueue();
  const jobId = `backfill-${userId}`;
  await withTimeout(
    (async () => {
      const existing = await queue.getJob(jobId);
      if (existing) {
        if (PENDING_STATES.has(await existing.getState())) return;
        await existing.remove();
      }
      await queue.add("backfill", { userId }, { jobId });
    })(),
    5_000,
    "Enqueue backfill",
  );
  await prisma.gmailSync.upsert({
    where: { userId },
    create: { userId, status: "QUEUED" },
    update: { status: "QUEUED", lastError: null },
  });
}

/** For scripts and tests: BullMQ doesn't close a client it was handed, so we do. */
export async function closeQueues(): Promise<void> {
  await globalForQueues.backfillQueue?.close().catch(() => undefined);
  if (globalForQueues.producerRedis) await closeRedisClient(globalForQueues.producerRedis);
  globalForQueues.backfillQueue = undefined;
  globalForQueues.producerRedis = undefined;
}
