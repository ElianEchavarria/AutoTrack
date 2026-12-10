import { env } from "@/lib/env";
import { prisma } from "@/server/db";
import { errorFields, log } from "@/server/logger";
import { enqueueSync } from "@/server/queue/queues";
import { historyIdGreater, parsePushBody } from "./notification";
import { createPushVerifier, PushAuthError, type PushClaims } from "./verify";

export interface PushDeps {
  verify: (authorization: string | null) => Promise<PushClaims>;
  findSync: (emailAddress: string) => Promise<{ userId: string; status: string; historyId: string | null } | null>;
  enqueue: (userId: string, historyId: string) => Promise<boolean>;
}

/**
 * Pub/Sub push webhook. Status codes are chosen for Pub/Sub's retry semantics:
 *  - 204 acknowledges: processed, or nothing to do (unknown mailbox, stale notification).
 *    Acking what we can't use stops pointless redelivery.
 *  - 401 for anything unauthenticated.
 *  - 500 only when retrying can help (Redis down): Pub/Sub redelivers with backoff.
 * Idempotent at two levels: a notification at or below the stored cursor is dropped here,
 * and the sync job id is derived from the historyId, so a redelivery maps to the same job.
 * Message-level dedupe (by gmailMessageId) happens in processing.
 */
export async function handlePush(request: Request, deps: PushDeps): Promise<Response> {
  try {
    await deps.verify(request.headers.get("authorization"));
  } catch (err) {
    if (err instanceof PushAuthError) {
      log.warn("push.rejected", { reason: err.message });
      return new Response(null, { status: 401 });
    }
    log.error("push.verify_failed", errorFields(err)); // e.g. couldn't fetch Google's keys
    return new Response(null, { status: 500 });
  }

  const notification = parsePushBody(await request.json().catch(() => null));
  if (!notification) {
    log.warn("push.malformed");
    return new Response(null, { status: 204 }); // redelivering a malformed message won't fix it
  }

  const sync = await deps.findSync(notification.emailAddress);
  if (!sync || sync.status !== "ACTIVE") {
    // Unknown (deleted) user, or a backfill that will pick these messages up itself.
    log.info("push.ignored", { reason: sync ? `status_${sync.status.toLowerCase()}` : "unknown_mailbox" });
    return new Response(null, { status: 204 });
  }
  if (!historyIdGreater(notification.historyId, sync.historyId)) {
    log.info("push.already_synced", { userId: sync.userId });
    return new Response(null, { status: 204 });
  }

  try {
    const added = await deps.enqueue(sync.userId, notification.historyId);
    log.info("push.enqueued", { userId: sync.userId, duplicate: !added });
    return new Response(null, { status: 204 });
  } catch (err) {
    log.error("push.enqueue_failed", { userId: sync.userId, ...errorFields(err) });
    return new Response(null, { status: 500 });
  }
}

let verifier: PushDeps["verify"] | undefined;

/** Production wiring; null when push isn't configured (the route then answers 404). */
export function defaultPushDeps(): PushDeps | null {
  const audience = env.PUBSUB_AUDIENCE;
  const serviceAccount = env.PUBSUB_SERVICE_ACCOUNT;
  if (!audience || !serviceAccount) return null;
  verifier ??= createPushVerifier({ audience, serviceAccount });
  return {
    verify: verifier,
    async findSync(emailAddress) {
      const user = await prisma.user.findUnique({
        where: { email: emailAddress },
        select: { id: true, gmailSync: { select: { status: true, historyId: true } } },
      });
      if (!user?.gmailSync) return null;
      return { userId: user.id, status: user.gmailSync.status, historyId: user.gmailSync.historyId };
    },
    enqueue: (userId, historyId) => enqueueSync(userId, `h${historyId}`),
  };
}
