import { extractDeadline } from "./deadline";
import { extractCompany, extractRole } from "./extract";
import { NEGATIVE_PATTERNS, PATTERNS, PRECEDENCE, STRONG, type Pattern, type RecruitingLabel } from "./patterns";
import { isRecruitingPlatform, senderKind } from "./senders";
import { normalizePunctuation, prepareBody } from "./text";
import type { ClassificationResult, ClassifierInput, Label } from "./types";

/** Subject lines are short and deliberate, so a phrase there counts more than in the body. */
const SUBJECT_MULTIPLIER = 1.5;

interface Hit {
  id: string;
  score: number;
  inSubject: boolean;
}

function match(patterns: Pattern[], subject: string, body: string): Hit[] {
  const hits: Hit[] = [];
  for (const p of patterns) {
    const inSubject = p.re.test(subject);
    const inBody = !p.subjectOnly && p.re.test(body);
    if (inSubject || inBody) hits.push({ id: p.id, score: p.weight * (inSubject ? SUBJECT_MULTIPLIER : 1), inSubject });
  }
  return hits;
}

/**
 * Recruiting language without a status phrase ("we'd like to move you forward to the next
 * round"). Not enough for the rules to label, but worth an LLM look.
 */
const VAGUE_RECRUITING =
  /\b(?:your (?:application|candidacy|interview)|application status|next round|next steps in (?:the|our) (?:process|interview)|recruiter|hiring manager|move (?:you )?forward|your (?:recent )?interest in (?:the|our))\b/;

/** Rules that mean "probably not recruiting, but the LLM should double-check". */
export const LLM_REVIEW_RULES = new Set(["vague_recruiting", "weak_only"]);

const sum = (hits: Hit[]) => hits.reduce((s, h) => s + h.score, 0);
const strongest = (hits: Hit[]) => [...hits].sort((a, b) => b.score - a.score)[0];
const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Stage 1 of the classification pipeline: deterministic, explainable, free.
 *
 * Decision procedure:
 *  1. Score every label by summing its matching phrase weights (subject x1.5), plus a
 *     sender bonus (assessment platform -> OA, scheduling tool -> INTERVIEW).
 *  2. No evidence, or only weak words like "unfortunately" from a non-recruiting
 *     sender -> NOT_RECRUITING. Job alerts and career-fair spam -> NOT_RECRUITING.
 *  3. Labels with strong evidence (score >= 3) are resolved by precedence:
 *     OFFER > REJECTION > INTERVIEW > OA > APPLIED. Rejections routinely say "thank
 *     you for applying", so APPLIED never conflicts; any other strong pair lowers
 *     confidence below the auto-apply threshold.
 *  4. Medium-only evidence yields a guess with confidence < 0.8: review (Phase 3: LLM).
 */
export function classifyWithRules(input: ClassifierInput): ClassificationResult {
  const subjectRaw = normalizePunctuation(input.subject).trim();
  const bodyRaw = prepareBody(input.text);
  const subject = subjectRaw.toLowerCase();
  const body = bodyRaw.toLowerCase();
  const kind = senderKind(input.from.domain);
  const platform = isRecruitingPlatform(kind);

  const hits = {} as Record<RecruitingLabel, Hit[]>;
  const scores: Partial<Record<Label, number>> = {};
  for (const label of PRECEDENCE) {
    hits[label] = match(PATTERNS[label], subject, body);
    scores[label] = sum(hits[label]);
  }
  if (kind === "assessment") {
    hits.OA_INVITE.push({ id: "sender.assessment_platform", score: 2, inSubject: false });
    scores.OA_INVITE = (scores.OA_INVITE ?? 0) + 2;
  }
  if (kind === "scheduling") {
    hits.INTERVIEW.push({ id: "sender.scheduling_platform", score: 2, inSubject: false });
    scores.INTERVIEW = (scores.INTERVIEW ?? 0) + 2;
  }

  const negative = match(NEGATIVE_PATTERNS, subject, body);
  const negativeScore = sum(negative);
  const maxScore = Math.max(...PRECEDENCE.map((l) => scores[l] ?? 0));

  const notRecruiting = (confidence: number, rule: string): ClassificationResult => ({
    label: "NOT_RECRUITING",
    confidence,
    rule,
    company: null,
    companyDomain: null,
    role: null,
    deadline: null,
    scores: { ...scores, NOT_RECRUITING: negativeScore },
  });

  if (maxScore === 0) {
    // A recruiting platform with no status phrase is odd: send it to review rather than drop it.
    if (platform) return notRecruiting(0.5, "sender.platform_without_status");
    if (!negative.length && (VAGUE_RECRUITING.test(subject) || VAGUE_RECRUITING.test(body))) {
      return notRecruiting(0.85, "vague_recruiting");
    }
    return notRecruiting(negative.length ? 0.97 : 0.95, strongest(negative)?.id ?? "no_signal");
  }
  if (negativeScore >= STRONG && negativeScore >= maxScore) {
    return notRecruiting(0.9, strongest(negative)!.id);
  }
  // "Unfortunately" and "interview" appear in newsletters every day. Without a recruiting
  // sender or a real phrase, that's noise. Bulk mail (List-Unsubscribe) needs more evidence.
  const weakCeiling = input.hasListUnsubscribe ? STRONG : 2;
  if (!platform && maxScore < weakCeiling) {
    return notRecruiting(0.85, "weak_only");
  }

  const strongLabels = PRECEDENCE.filter((l) => (scores[l] ?? 0) >= STRONG);
  let label: RecruitingLabel;
  let confidence: number;

  if (strongLabels.length > 0) {
    label = strongLabels[0]!;
    const conflicts = strongLabels.filter((l) => l !== label && l !== "APPLIED");
    confidence = 0.85;
    if (platform) confidence += 0.05;
    if (hits[label].some((h) => h.inSubject)) confidence += 0.05;
    if (conflicts.length > 0) confidence -= 0.25;
    // Marketing mail (List-Unsubscribe, not an ATS) that only matches in the body is how
    // workshop promos and digests read as "rejection" or "offer". Make the LLM decide.
    if (input.hasListUnsubscribe && !platform && !hits[label].some((h) => h.inSubject)) {
      confidence = Math.min(confidence, 0.7);
    }
  } else {
    label = PRECEDENCE.reduce((best, l) => ((scores[l] ?? 0) > (scores[best] ?? 0) ? l : best), PRECEDENCE[0]!);
    confidence = Math.min(0.7, 0.5 + 0.05 * maxScore);
  }

  const { company, companyDomain } = extractCompany({
    fromName: input.from.name,
    fromAddress: input.from.address,
    fromDomain: input.from.domain,
    senderKind: kind,
    subject: subjectRaw,
    body: bodyRaw,
    selfNames: input.selfNames,
  });

  const needsDeadline = label === "OA_INVITE" || label === "INTERVIEW";
  return {
    label,
    confidence: round(Math.min(0.97, Math.max(0, confidence))),
    rule: strongest(hits[label])?.id ?? "unknown",
    company,
    companyDomain,
    role: extractRole(subjectRaw, bodyRaw),
    deadline: needsDeadline ? extractDeadline(`${subjectRaw}\n${bodyRaw}`, input.receivedAt, input.timeZone) : null,
    scores: { ...scores, NOT_RECRUITING: negativeScore },
  };
}
