import { AUTO_APPLY_THRESHOLD, type ClassificationResult } from "./types";

export interface ProcessDecision {
  /** Changes the board immediately. */
  autoApply: boolean;
  /** Waits in the Needs-review queue. */
  review: boolean;
  /** Keep sender/subject. False for confidently non-recruiting mail: we store only its id. */
  keepMetadata: boolean;
}

/**
 * Pure policy, separated from persistence so it is easy to test and to explain.
 * `threadMatched`: an earlier email in the same Gmail thread is already on a card.
 */
export function decide(result: ClassificationResult, threadMatched = false): ProcessDecision {
  const confident = result.confidence >= AUTO_APPLY_THRESHOLD;
  const recruiting = result.label !== "NOT_RECRUITING";
  // Without a company (or a thread) we can't attach it to a card, so a human looks at it.
  const autoApply = recruiting && confident && (result.company !== null || threadMatched);
  const review = !confident || (recruiting && !autoApply);
  return { autoApply, review, keepMetadata: recruiting || review };
}

/**
 * Classify one email and fold it into the user's applications. Idempotent: the same
 * Gmail message delivered twice (backfill + push, or a retried job) is a no-op the
 * second time, guaranteed by the (userId, gmailMessageId) unique constraint.
 */
