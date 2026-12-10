import { UnrecoverableError, Worker } from "bullmq";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { closeRedisClient, createRedisClient } from "./connection";
import { backfillQueue, closeQueues, enqueueBackfill, QUEUE_NAMES } from "./queues";

if (!process.env.REDIS_URL?.endsWith("/15") || !new URL(process.env.DATABASE_URL ?? "x://x/none").pathname.endsWith("_test")) {
  throw new Error("Queue integration tests must run via `npm run test:int` (Redis DB 15, *_test Postgres).");
}

let userId: string;

beforeEach(async () => {
  await backfillQueue().obliterate({ force: true });
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  userId = (await prisma.user.create({ data: { email: "queue@test.dev" } })).id;
});

afterAll(async () => {
  await closeQueues();
  await prisma.$disconnect();
});

describe("enqueueBackfill (Redis)", () => {
  it("collapses repeated enqueues into one pending job", async () => {
    await enqueueBackfill(userId);
    await enqueueBackfill(userId);
    expect(await backfillQueue().getJobCounts("waiting")).toEqual({ waiting: 1 });
    expect((await prisma.gmailSync.findUniqueOrThrow({ where: { userId } })).status).toBe("QUEUED");
  });

  it("re-runs after a failed job instead of silently ignoring the request", async () => {
    await enqueueBackfill(userId);

    const redis = createRedisClient("worker");
    const worker = new Worker(QUEUE_NAMES.gmailBackfill, async () => {
      throw new UnrecoverableError("revoked");
    }, { connection: redis });
    await new Promise<void>((resolve) => worker.once("failed", () => resolve()));
    await worker.close();
    await closeRedisClient(redis);
    expect(await backfillQueue().getJobCounts("failed", "waiting")).toEqual({ failed: 1, waiting: 0 });

    await enqueueBackfill(userId);
    expect(await backfillQueue().getJobCounts("failed", "waiting")).toEqual({ failed: 0, waiting: 1 });
  });
});

describe("enqueueSync (Redis)", () => {
  it("maps a redelivered notification to the same job", async () => {
    const { enqueueSync, getQueue } = await import("./queues");
    const sync = getQueue(QUEUE_NAMES.gmailSync);
    await sync.obliterate({ force: true });
    expect(await enqueueSync(userId, "h150")).toBe(true);
    expect(await enqueueSync(userId, "h150")).toBe(false);
    expect(await enqueueSync(userId, "h151")).toBe(true);
    expect(await sync.getJobCounts("waiting")).toEqual({ waiting: 2 });
    await sync.obliterate({ force: true });
  });
});
