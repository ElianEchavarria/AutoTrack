import { env } from "@/lib/env";
import { prisma } from "@/server/db";
import { errorFields, log } from "@/server/logger";
import type { GmailClient } from "./client";
import { GmailApiError, GmailAuthError } from "./errors";

/** Renew this long before expiry. Watches last 7 days; Google suggests renewing daily. */
export const WATCH_RENEW_BEFORE_MS = 2 * 24 * 3600 * 1000;

/**
 * Subscribe (or re-subscribe) a mailbox to push notifications. Calling watch again on an
 * active watch simply extends it, so renewal and first registration are the same call.
 *
 * Only INBOX changes notify: that covers new mail (including the Promotions tab) without
 * waking us for every label change or sent message. Mail a user's filters archive is
 * still caught by the poll sweep.
 *
 * Never throws: push is an optimization; polling keeps the board current without it.
 */
export async function ensureWatch(userId: string, gmail: GmailClient): Promise<Date | null> {
  const topicName = env.GMAIL_PUBSUB_TOPIC;
  if (!topicName) return null;
  try {
    const res = await gmail.watch({ topicName, labelIds: ["INBOX"] });
    const expiresAt = new Date(Number(res.expiration));
    await prisma.gmailSync.update({ where: { userId }, data: { watchExpiresAt: expiresAt } });
    log.info("gmail.watch_registered", { userId, expiresAt: expiresAt.toISOString() });
    return expiresAt;
  } catch (err) {
    if (err instanceof GmailAuthError) throw err; // the caller marks the connection broken
    const hint =
      err instanceof GmailApiError && (err.status === 403 || err.status === 400)
        ? "Check GMAIL_PUBSUB_TOPIC and that gmail-api-push@system.gserviceaccount.com has Pub/Sub Publisher on the topic."
        : undefined;
    log.warn("gmail.watch_failed", { userId, hint, ...errorFields(err) });
    return null;
  }
}

/** Best-effort: stop notifications for a mailbox (account deletion). */
export async function stopWatch(gmail: GmailClient): Promise<boolean> {
  try {
    await gmail.stop();
    return true;
  } catch {
    return false;
  }
}
