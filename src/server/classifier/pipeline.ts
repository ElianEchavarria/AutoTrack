import type { LlmClassification, LlmClassifier, LlmUsageRecord } from "@/server/llm/classify";
import { prepareForLlm } from "@/server/llm/prepare";
import { classifyWithRules, LLM_REVIEW_RULES } from "./rules";
import { AUTO_APPLY_THRESHOLD, type ClassificationResult, type ClassifierInput } from "./types";

/**
 * The two-stage classifier: deterministic rules first, the LLM only for what they can't
 * settle. Kept free of database access so the eval script runs the exact same code.
 */

export type ClassifierSource = "RULES" | "LLM";

export interface PipelineResult {
  result: ClassificationResult;
  source: ClassifierSource;
  /** Present whenever the LLM was called, including calls whose answer was unusable. */
  usage: LlmUsageRecord | null;
  /** Why an LLM-eligible email stayed with the rules result. */
  llmSkipped: "not_needed" | "no_llm" | "over_budget" | "unavailable" | "refused" | "truncated" | "unparseable" | "error" | null;
}

/**
 * Unsure; a confident recruiting email we can't attach to a company; or "not recruiting"
 * on thin evidence (vague recruiting language). The last kind stays not-recruiting if the
 * LLM is unavailable, so it never floods the review queue.
 */
export function needsLlm(rules: ClassificationResult): boolean {
  if (rules.confidence < AUTO_APPLY_THRESHOLD) return true;
  if (LLM_REVIEW_RULES.has(rules.rule)) return true;
  return rules.label !== "NOT_RECRUITING" && rules.company === null;
}

const LEGAL_SUFFIX = /(?:,?\s+(?:inc|llc|ltd|corp|corporation|plc|gmbh|l\.?p))\.?$/i;
const MAX_DEADLINE_HORIZON_MS = 120 * 24 * 3600_000;

function parseDeadline(iso: string | null, receivedAt: Date): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const delta = d.getTime() - receivedAt.getTime();
  return delta > 0 && delta < MAX_DEADLINE_HORIZON_MS ? d : null;
}

/**
 * The LLM decides the label. Fields fall back to what the rules found; the rules'
 * deadline wins because it applies the user's time zone deterministically.
 */
export function mergeLlm(rules: ClassificationResult, llm: LlmClassification, model: string, receivedAt: Date): ClassificationResult {
  const rule = `llm:${model} (rules: ${rules.rule})`;
  if (llm.label === "NOT_RECRUITING") {
    return { ...rules, label: "NOT_RECRUITING", confidence: llm.confidence, rule, company: null, companyDomain: null, role: null, deadline: null };
  }
  const company = llm.company ? llm.company.replace(LEGAL_SUFFIX, "").trim().slice(0, 80) || null : null;
  const needsDeadline = llm.label === "OA_INVITE" || llm.label === "INTERVIEW";
  return {
    ...rules,
    label: llm.label,
    confidence: llm.confidence,
    rule,
    company: company ?? rules.company,
    role: llm.role?.slice(0, 120) ?? rules.role,
    deadline: needsDeadline ? (rules.deadline ?? parseDeadline(llm.deadline, receivedAt)) : null,
  };
}

export async function classifyEmail(
  input: ClassifierInput,
  opts: { llm: LlmClassifier | null; llmAllowed?: () => Promise<boolean> | boolean },
): Promise<PipelineResult> {
  const rules = classifyWithRules(input);
  if (!needsLlm(rules)) return { result: rules, source: "RULES", usage: null, llmSkipped: "not_needed" };
  if (!opts.llm) return { result: rules, source: "RULES", usage: null, llmSkipped: "no_llm" };
  if (opts.llmAllowed && !(await opts.llmAllowed())) return { result: rules, source: "RULES", usage: null, llmSkipped: "over_budget" };

  const outcome = await opts.llm.classify(
    prepareForLlm({ from: input.from, subject: input.subject, text: input.text, receivedAt: input.receivedAt }, input.selfNames),
  );
  if (!outcome.ok) return { result: rules, source: "RULES", usage: outcome.usage, llmSkipped: outcome.reason };
  return {
    result: mergeLlm(rules, outcome.classification, opts.llm.model, input.receivedAt),
    source: "LLM",
    usage: outcome.usage,
    llmSkipped: null,
  };
}
