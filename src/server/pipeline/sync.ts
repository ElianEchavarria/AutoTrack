import { prisma } from "@/server/db";
import { GmailApiError, GmailAuthError, gmailClientForUser } from "@/server/gmail";
import type { GmailClient } from "@/server/gmail/client";
import { log } from "@/server/logger";
import { historyIdGreater } from "@/server/pubsub/notification";
import { BACKFILL_DAYS } from "./backfill";
import { isScannable, MAIL_FILTER, processMessageIds, scanContext, unknownIds, type ScanOutcomes } from "./scan";

/** A history backlog beyond this is treated like a gap: a bounded re-scan is cheaper to reason about. */
const MAX_HISTORY_MESSAGES = 5_000;
const DAY_MS = 24 * 3600 * 1000;

export type SyncResult =
  | { status: "skipped"; reason: string }
  | { status: "synced"; mode: "history" | "gap_rescan"; found: number; outcomes: ScanOutcomes; historyId: string };

/** Some messages couldn't be processed; the cursor was left in place so a retry sees them again. */
export class SyncIncompleteError extends Error {
  constructor(readonly failed: number) {
    super(`${failed} message(s) could not be processed; retrying from the same cursor`);
    this.name = "SyncIncompleteError";
  }
}

/**
 * Incremental sync: process everything that arrived since the stored historyId.
 *
 * Triggered by push notifications and by the poll sweep; both just mean "look again", so
 * the job never trusts a notification's contents beyond that. The caller guarantees one
 * sync per user at a time. The cursor only moves forward and only after the messages
 * before it were processed, so a crash mid-sync re-reads (deduped) instead of skipping.
 * The same goes for a message that fails: the job throws and retries from the same cursor.
 * Only the last attempt (`finalAttempt`) moves past it, logged as sync.messages_abandoned,
 * so one message that can never be parsed doesn't block a mailbox forever. A Re-scan
 * still picks an abandoned message up, because it was never stored.
 *
 * historyId gaps: Gmail keeps history for about a week. If the cursor is older (worker
 * down for days, user idle), history.list answers 404 and we fall back to a re-scan of the
 * mail received since the last successful sync, then restart from a fresh cursor.
 */
export async function runIncrementalSync(
  userId: string,
  gmail: GmailClient = gmailClientForUser(userId),
  opts: { finalAttempt?: boolean } = {},
): Promise<SyncResult> {
  const sync = await prisma.gmailSync.findUnique({ where: { userId } });
  // A backfill in progress records its own cursor; an errored account needs the user to act.
  if (!sync || sync.status !== "ACTIVE") return { status: "skipped", reason: sync ? `status_${sync.status.toLowerCase()}` : "no_sync" };
  if (!sync.historyId) return { status: "skipped", reason: "no_cursor" };
  const ctx = await scanContext(userId);
  if (!ctx) return { status: "skipped", reason: "user_deleted" };

  try {
    const changes = await readHistory(gmail, sync.historyId);
    let result: SyncResult;
    if (changes) {
      const todo = await unknownIds(userId, changes.ids);
      const outcomes = await processMessageIds(userId, gmail, todo, ctx);
      result = { status: "synced", mode: "history", found: changes.ids.length, outcomes, historyId: changes.historyId };
    } else {
      // Cursor expired. Start the new cursor *before* listing, as the backfill does, so
      // nothing that arrives during the re-scan falls between the two.
      const profile = await gmail.getProfile();
      const since = gapRescanStart(sync.lastSyncedAt ?? sync.backfillCompletedAt, new Date());
      const ids = await gmail.listAllMessageIds(`after:${Math.floor(since.getTime() / 1000)} ${MAIL_FILTER}`);
      const todo = (await unknownIds(userId, ids)).reverse();
      const outcomes = await processMessageIds(userId, gmail, todo, ctx);
      result = { status: "synced", mode: "gap_rescan", found: ids.length, outcomes, historyId: profile.historyId };
      log.warn("sync.history_gap", { userId, since: since.toISOString(), rescanned: todo.length });
    }

    if (result.outcomes.failed > 0) {
      if (!opts.finalAttempt) throw new SyncIncompleteError(result.outcomes.failed);
      log.error("sync.messages_abandoned", { userId, failed: result.outcomes.failed, hint: "Re-scan in Settings to try them again." });
    }

    // Monotonic: never move the cursor backwards (e.g. a gap re-scan racing a newer cursor).
    const current = await prisma.gmailSync.findUnique({ where: { userId }, select: { historyId: true } });
    await prisma.gmailSync.update({
      where: { userId },
      data: {
        lastSyncedAt: new Date(),
        lastError: null,
        ...(historyIdGreater(result.historyId, current?.historyId) ? { historyId: result.historyId } : {}),
      },
    });
    if (result.found > 0) log.info("sync.completed", { userId, mode: result.mode, found: result.found, ...result.outcomes });
    return result;
  } catch (err) {
    if (err instanceof GmailAuthError) {
      await prisma.gmailSync.update({ where: { userId }, data: { status: "ERROR", lastError: err.message } });
    }
    throw err;
  }
}

/** New message ids since `startHistoryId`, oldest first; null if the cursor has expired. */
export async function readHistory(gmail: GmailClient, startHistoryId: string): Promise<{ ids: string[]; historyId: string } | null> {
  const ids = new Set<string>();
  let pageToken: string | undefined;
  let historyId = startHistoryId;
  try {
    do {
      const page = await gmail.listHistory({ startHistoryId, pageToken });
      for (const h of page.history ?? []) {
        for (const { message } of h.messagesAdded ?? []) {
          if (isScannable(message.labelIds)) ids.add(message.id);
        }
      }
      historyId = page.historyId;
      pageToken = page.nextPageToken;
      if (ids.size > MAX_HISTORY_MESSAGES) return null;
    } while (pageToken);
  } catch (err) {
    if (err instanceof GmailApiError && err.status === 404) return null;
    throw err;
  }
  return { ids: [...ids], historyId };
}

/** Re-scan from a day before the last good sync (clock skew, late delivery), at most 90 days back. */
export function gapRescanStart(lastGood: Date | null, now: Date): Date {
  const floor = now.getTime() - BACKFILL_DAYS * DAY_MS;
  if (!lastGood) return new Date(floor);
  return new Date(Math.max(floor, lastGood.getTime() - DAY_MS));
}
