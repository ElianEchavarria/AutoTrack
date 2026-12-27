import { Redis } from "ioredis";
import { env } from "@/lib/env";
import { log } from "@/server/logger";

/**
 * Redis clients for BullMQ, built from REDIS_URL (redis:// or rediss:// for TLS).
 *
 * We construct the client ourselves rather than passing connection options: BullMQ 6 treats
 * ioredis as an optional peer and can't `require` it from native ESM.
 *
 * - Worker: `maxRetriesPerRequest: null` is required by BullMQ so blocking commands
 *   wait out Redis blips instead of erroring.
 * - Producer (the web app): no offline queue and a short connect timeout, so an enqueue
 *   fails fast instead of hanging a request while Redis is down.
 */
export function createRedisClient(role: "producer" | "worker"): Redis {
  const client = new Redis(env.REDIS_URL, {
    connectTimeout: 5_000,
    family: 0, // IPv4 or IPv6: private networks such as Railway's can be IPv6
    ...(role === "worker" ? { maxRetriesPerRequest: null } : { maxRetriesPerRequest: 1, enableOfflineQueue: false }),
  });

  // Without a listener ioredis prints a stack trace on every reconnect attempt. Log one
  // line per outage instead, and one when it recovers.
  let down = false;
  client.on("error", (err: Error & { code?: string }) => {
    if (down) return;
    down = true;
    log.warn("redis.unavailable", { role, code: err.code ?? err.name });
  });
  client.on("ready", () => {
    if (down) log.info("redis.recovered", { role });
    down = false;
  });
  return client;
}

/** QUIT needs a live connection; when Redis is unreachable just drop the socket. */
export async function closeRedisClient(client: Redis): Promise<void> {
  await client.quit().catch(() => client.disconnect());
}

/** Rejects if `promise` doesn't settle within `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const CONNECTION_ERROR_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENOTFOUND", "EPIPE"]);

/** Redis connectivity errors are logged once per outage by the client; callers can skip them. */
export function isRedisConnectionError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return typeof code === "string" && CONNECTION_ERROR_CODES.has(code);
}
