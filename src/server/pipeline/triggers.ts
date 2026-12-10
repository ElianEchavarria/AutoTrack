import { hasGmailReadonlyScope } from "@/server/auth/google";
import { prisma } from "@/server/db";
import { errorFields, log } from "@/server/logger";
import { enqueueBackfill } from "@/server/queue/queues";

/**
 * Called on every sign-in. Starts the 90-day scan unless the account is already synced.
 * Re-enqueueing a pending scan is a no-op (enqueueBackfill dedupes), so a status stuck
 * at QUEUED or ERROR always recovers by signing in again.
 * Never throws: a Redis outage must not block sign-in.
 */
export async function startBackfillIfNeeded(userId: string, grantedScope: string | null | undefined): Promise<void> {
  if (!hasGmailReadonlyScope(grantedScope)) return;
  try {
    const sync = await prisma.gmailSync.findUnique({ where: { userId }, select: { status: true } });
    if (sync?.status === "ACTIVE") return;
    await enqueueBackfill(userId);
  } catch (err) {
    log.error("backfill.enqueue_failed", { userId, ...errorFields(err) });
  }
}
