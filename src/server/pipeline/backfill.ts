import { prisma } from "@/server/db";
import { GmailAuthError, gmailClientForUser } from "@/server/gmail";
import { ensureWatch } from "@/server/gmail/watch";
import { log } from "@/server/logger";
import { emptyOutcomes, MAIL_FILTER, processMessageIds, scanContext, unknownIds, type ScanOutcomes } from "./scan";

export const BACKFILL_DAYS = 90;

export function backfillQuery(days = BACKFILL_DAYS): string {
  return `newer_than:${days}d ${MAIL_FILTER}`;
}

const MAX_MESSAGES = 10_000;

export interface BackfillSummary {
  listed: number;
  skippedExisting: number;
  outcomes: ScanOutcomes;
}

/**
 * Scan the last 90 days of mail and classify each message.
 *
 * Safe to run more than once (a retry, or the user pressing "Re-scan"): messages already
 * in the database are skipped before any Gmail call, and processing is idempotent.
 * Records the mailbox historyId at the *start*, so incremental sync resumes from before
 * the first message we scanned: overlap is deduped, gaps are impossible.
 */
export async function runBackfill(
  userId: string,
  opts: { onProgress?: (processed: number, total: number) => Promise<void> | void } = {},
): Promise<BackfillSummary> {
  const ctx = await scanContext(userId);
  if (!ctx) {
    log.info("backfill.user_deleted", { userId });
    return { listed: 0, skippedExisting: 0, outcomes: emptyOutcomes() };
  }
  await prisma.gmailSync.upsert({
    where: { userId },
    create: { userId, status: "BACKFILLING", backfillStartedAt: new Date(), backfillProcessed: 0, lastError: null },
    update: { status: "BACKFILLING", backfillStartedAt: new Date(), backfillProcessed: 0, backfillTotal: null, lastError: null },
  });

  try {
    const gmail = gmailClientForUser(userId);
    const profile = await gmail.getProfile();
    const ids = await gmail.listAllMessageIds(backfillQuery(), MAX_MESSAGES);
    // Oldest first, so the board fills in the order things happened (status is order-independent anyway).
    const todo = (await unknownIds(userId, ids)).reverse();
    await prisma.gmailSync.update({ where: { userId }, data: { backfillTotal: todo.length } });

    const outcomes = await processMessageIds(userId, gmail, todo, ctx, async (processed) => {
      await prisma.gmailSync.update({ where: { userId }, data: { backfillProcessed: processed } });
      await opts.onProgress?.(processed, todo.length);
    });

    const sync = await prisma.gmailSync.findUnique({ where: { userId }, select: { historyId: true } });
    await prisma.gmailSync.update({
      where: { userId },
      data: {
        status: "ACTIVE",
        backfillCompletedAt: new Date(),
        lastSyncedAt: new Date(),
        // Keep an existing cursor: incremental sync may already have advanced it past this scan.
        ...(sync?.historyId ? {} : { historyId: profile.historyId }),
      },
    });
    await ensureWatch(userId, gmail);

    const summary = { listed: ids.length, skippedExisting: ids.length - todo.length, outcomes };
    await logCompleted(userId, summary);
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

/** Routing and cost, in the eval's terms: how much the rules settled vs. the LLM, and what it cost. */
async function logCompleted(userId: string, summary: BackfillSummary): Promise<void> {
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
}
