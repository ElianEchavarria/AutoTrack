import { mapWithConcurrency } from "@/lib/concurrency";
import { prisma } from "@/server/db";
import { GmailApiError, GmailAuthError, parseGmailMessage } from "@/server/gmail";
import type { GmailClient } from "@/server/gmail/client";
import { defaultLlmClassifier, type LlmClassifier } from "@/server/llm/classify";
import { errorFields, log } from "@/server/logger";
import { processMessage, type ProcessOutcome } from "./process-message";

/**
 * Mail we never look at. Chats, sent mail and drafts aren't status updates; the Social and
 * Forums tabs never contain them, and skipping them cuts a scan by about a third.
 * Promotions stays in: some ATS mail lands there. Gmail search already excludes spam/trash.
 */
export const MAIL_FILTER = "-in:chats -in:sent -in:drafts -category:social -category:forums";

/** The same filter for messages that arrive through history.list, by label. */
const SKIPPED_LABELS = new Set(["CHAT", "SENT", "DRAFT", "SPAM", "TRASH", "CATEGORY_SOCIAL", "CATEGORY_FORUMS"]);

export function isScannable(labelIds: readonly string[] | undefined): boolean {
  return !(labelIds ?? []).some((l) => SKIPPED_LABELS.has(l));
}

/** Gmail allows ~15,000 quota units/user/minute; the client paces the rate, this caps requests in flight. */
const FETCH_CONCURRENCY = 4;
const BATCH_SIZE = 50;

/** "gone": deleted between listing and fetching (common for live sync), not an error. */
export type ScanOutcomes = Record<ProcessOutcome | "failed" | "gone", number>;

export const emptyOutcomes = (): ScanOutcomes => ({ duplicate: 0, not_recruiting: 0, review: 0, applied: 0, failed: 0, gone: 0 });

export interface ScanContext {
  timeZone: string;
  selfNames: string[];
  llm: LlmClassifier | null;
}

export async function scanContext(userId: string): Promise<ScanContext | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true, name: true } });
  if (!user) return null;
  return { timeZone: user.timezone, selfNames: user.name ? [user.name] : [], llm: defaultLlmClassifier() };
}

/** Ids not yet in the database. Known messages cost no Gmail call at all. */
export async function unknownIds(userId: string, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const known = new Set(
    (await prisma.email.findMany({ where: { userId, gmailMessageId: { in: [...ids] } }, select: { gmailMessageId: true } })).map(
      (e) => e.gmailMessageId,
    ),
  );
  return ids.filter((id) => !known.has(id));
}

/**
 * Fetch, classify and store messages, in batches. Bodies live only inside this loop.
 * One message failing is logged and counted, not fatal; a revoked grant is fatal.
 */
export async function processMessageIds(
  userId: string,
  gmail: GmailClient,
  ids: readonly string[],
  ctx: ScanContext,
  onBatch?: (processed: number) => Promise<void> | void,
): Promise<ScanOutcomes> {
  const outcomes = emptyOutcomes();
  for (let start = 0; start < ids.length; start += BATCH_SIZE) {
    const batch = ids.slice(start, start + BATCH_SIZE);
    const results = await mapWithConcurrency(batch, FETCH_CONCURRENCY, async (id) => {
      const parsed = parseGmailMessage(await gmail.getMessage(id));
      return processMessage(userId, parsed, ctx);
    });
    for (const r of results) {
      if (r.status === "fulfilled") outcomes[r.value]++;
      else {
        if (r.reason instanceof GmailAuthError) throw r.reason;
        if (r.reason instanceof GmailApiError && r.reason.status === 404) {
          outcomes.gone++;
          continue;
        }
        outcomes.failed++;
        log.warn("scan.message_failed", { userId, ...errorFields(r.reason) });
      }
    }
    await onBatch?.(Math.min(start + batch.length, ids.length));
  }
  return outcomes;
}
