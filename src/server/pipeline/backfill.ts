import { mapWithConcurrency } from "@/lib/concurrency";
import { prisma } from "@/server/db";
import { GmailAuthError, gmailClientForUser, parseGmailMessage } from "@/server/gmail";
import { defaultLlmClassifier } from "@/server/llm/classify";
import { errorFields, log } from "@/server/logger";
import { processMessage, type ProcessOutcome } from "./process-message";

export const BACKFILL_DAYS = 90;

/**
 * What we scan. Social/forum tabs never contain application status mail, and skipping
 * them typically cuts the scan by a third. Promotions stays in: some ATS mail lands there.
 */
export function backfillQuery(days = BACKFILL_DAYS): string {
  return `newer_than:${days}d -in:chats -in:sent -in:drafts -category:social -category:forums`;
}

/** Gmail allows 250 quota units/user/second; messages.get costs 5. 8 in flight stays well under. */
const FETCH_CONCURRENCY = 4; // Gmail also limits requests in flight per user; the client paces the rate
const BATCH_SIZE = 50;
const MAX_MESSAGES = 10_000;

export interface BackfillSummary {
  listed: number;
  skippedExisting: number;
  outcomes: Record<ProcessOutcome | "failed", number>;
}

/**
 * Scan the last 90 days of mail and classify each message.
 *
 * Safe to run more than once (a retry, or the user pressing "Re-scan"): messages already
 * in the database are skipped before any Gmail call, and processing is idempotent.
 * Records the mailbox historyId at the *start*, so incremental sync (Phase 4) resumes
 * from before the first message we scanned: overlap is deduped, gaps are impossible.
 */
export async function runBackfill(
  userId: string,
  opts: { onProgress?: (processed: number, total: number) => Promise<void> | void } = {},
): Promise<BackfillSummary> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true, name: true } });
  if (!user) {
    log.info("backfill.user_deleted", { userId });
    return { listed: 0, skippedExisting: 0, outcomes: { duplicate: 0, not_recruiting: 0, review: 0, applied: 0, failed: 0 } };
  }
  await prisma.gmailSync.upsert({
    where: { userId },
    create: { userId, status: "BACKFILLING", backfillStartedAt: new Date(), backfillProcessed: 0, lastError: null },
    update: { status: "BACKFILLING", backfillStartedAt: new Date(), backfillProcessed: 0, backfillTotal: null, lastError: null },
  });

  const llm = defaultLlmClassifier();
  try {
    const gmail = gmailClientForUser(userId);
    const profile = await gmail.getProfile();
    const ids = await gmail.listAllMessageIds(backfillQuery(), MAX_MESSAGES);

    const known = new Set(
      (
        await prisma.email.findMany({ where: { userId, gmailMessageId: { in: ids } }, select: { gmailMessageId: true } })
      ).map((e) => e.gmailMessageId),
    );
    // Oldest first, so the board fills in the order things happened (status is order-independent anyway).
    const todo = ids.filter((id) => !known.has(id)).reverse();

    await prisma.gmailSync.update({ where: { userId }, data: { backfillTotal: todo.length } });

    const summary: BackfillSummary = {
      listed: ids.length,
      skippedExisting: known.size,
      outcomes: { duplicate: 0, not_recruiting: 0, review: 0, applied: 0, failed: 0 },
    };

    for (let start = 0; start < todo.length; start += BATCH_SIZE) {
      const batch = todo.slice(start, start + BATCH_SIZE);
      const results = await mapWithConcurrency(batch, FETCH_CONCURRENCY, async (id) => {
        const parsed = parseGmailMessage(await gmail.getMessage(id));
        return processMessage(userId, parsed, { timeZone: user.timezone, selfNames: user.name ? [user.name] : [], llm });
      });

      for (const r of results) {
        if (r.status === "fulfilled") summary.outcomes[r.value]++;
        else {
          if (r.reason instanceof GmailAuthError) throw r.reason;
          summary.outcomes.failed++;
          log.warn("backfill.message_failed", { userId, ...errorFields(r.reason) });
        }
      }

      const processed = Math.min(start + batch.length, todo.length);
      await prisma.gmailSync.update({ where: { userId }, data: { backfillProcessed: processed } });
      await opts.onProgress?.(processed, todo.length);
    }

    await prisma.gmailSync.update({
      where: { userId },
      data: {
        status: "ACTIVE",
        backfillCompletedAt: new Date(),
        lastSyncedAt: new Date(),
        // Keep an existing (newer) cursor if incremental sync already advanced it.
        ...(await shouldSetHistoryId(userId) ? { historyId: profile.historyId } : {}),
      },
    });
    // Routing and cost, per the eval's terms: how much the rules settled vs. the LLM, and what it cost.
    const [bySource, cost] = await Promise.all([
      prisma.email.groupBy({ by: ["classifiedBy"], where: { userId }, _count: true }),
      prisma.llmUsage.aggregate({ where: { userId }, _sum: { costUsd: true }, _count: true }),
    ]);
    const decided = Object.fromEntries(bySource.map((g) => [g.classifiedBy ?? "NONE", g._count]));
    log.info("backfill.completed", {
      userId,
      listed: summary.listed,
      skipped: summary.skippedExisting,
      ...summary.outcomes,
      decidedByRules: decided.RULES ?? 0,
      decidedByLlm: decided.LLM ?? 0,
      llmCalls: cost._count,
      llmCostUsd: Number(cost._sum.costUsd ?? 0),
    });
    return summary;
  } catch (err) {
    await prisma.gmailSync.update({
      where: { userId },
      data: {
        status: "ERROR",
        lastError: err instanceof GmailAuthError ? err.message : "Sync failed. It will retry automatically.",
      },
    });
    throw err;
  }
}

async function shouldSetHistoryId(userId: string): Promise<boolean> {
  const sync = await prisma.gmailSync.findUnique({ where: { userId }, select: { historyId: true } });
  return !sync?.historyId;
}
