import type { Label } from "@/server/classifier/types";

export const ALL_LABELS: readonly Label[] = ["APPLIED", "OA_INVITE", "INTERVIEW", "REJECTION", "OFFER", "NOT_RECRUITING"];

export interface EvalRow {
  id: string;
  expected: Label;
  predicted: Label;
  source: "RULES" | "LLM";
  /** Would this prediction change the board without review? */
  autoApplied: boolean;
  /** Sent to Needs review instead. */
  review: boolean;
  costUsd: number;
  llmCalled: boolean;
  /** Present when the dataset labels a company for this email. */
  companyCorrect?: boolean;
}

export interface ClassMetrics {
  precision: number | null;
  recall: number | null;
  f1: number | null;
  support: number;
}

export interface EvalMetrics {
  total: number;
  accuracy: number;
  perClass: Record<Label, ClassMetrics>;
  /** confusion[expected][predicted] = count */
  confusion: Record<Label, Record<Label, number>>;
  /** Of the emails that would change the board automatically, the share labeled correctly. */
  autoApplyPrecision: number | null;
  autoApplyRate: number;
  reviewRate: number;
  rulesShare: number;
  llmShare: number;
  llmCalls: number;
  totalCostUsd: number;
  costPerEmailUsd: number;
  costPerLlmCallUsd: number | null;
  companyAccuracy: number | null;
  companyLabeled: number;
}

const ratio = (num: number, den: number): number | null => (den === 0 ? null : num / den);

export function computeMetrics(rows: readonly EvalRow[]): EvalMetrics {
  const confusion = Object.fromEntries(
    ALL_LABELS.map((e) => [e, Object.fromEntries(ALL_LABELS.map((p) => [p, 0]))]),
  ) as Record<Label, Record<Label, number>>;
  for (const r of rows) confusion[r.expected][r.predicted]++;

  const perClass = Object.fromEntries(
    ALL_LABELS.map((label) => {
      const tp = confusion[label][label];
      const predicted = ALL_LABELS.reduce((s, e) => s + confusion[e][label], 0);
      const support = ALL_LABELS.reduce((s, p) => s + confusion[label][p], 0);
      const precision = ratio(tp, predicted);
      const recall = ratio(tp, support);
      let f1: number | null = null;
      if (precision !== null && recall !== null) f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
      return [label, { precision, recall, f1, support }];
    }),
  ) as Record<Label, ClassMetrics>;

  const n = rows.length;
  const correct = rows.filter((r) => r.expected === r.predicted).length;
  const auto = rows.filter((r) => r.autoApplied);
  const llmCalls = rows.filter((r) => r.llmCalled).length;
  const totalCostUsd = rows.reduce((s, r) => s + r.costUsd, 0);
  const companyRows = rows.filter((r) => r.companyCorrect !== undefined);

  return {
    total: n,
    accuracy: n ? correct / n : 0,
    perClass,
    confusion,
    autoApplyPrecision: ratio(auto.filter((r) => r.expected === r.predicted).length, auto.length),
    autoApplyRate: n ? auto.length / n : 0,
    reviewRate: n ? rows.filter((r) => r.review).length / n : 0,
    rulesShare: n ? rows.filter((r) => r.source === "RULES").length / n : 0,
    llmShare: n ? rows.filter((r) => r.source === "LLM").length / n : 0,
    llmCalls,
    totalCostUsd,
    costPerEmailUsd: n ? totalCostUsd / n : 0,
    costPerLlmCallUsd: ratio(totalCostUsd, llmCalls),
    companyAccuracy: ratio(companyRows.filter((r) => r.companyCorrect).length, companyRows.length),
    companyLabeled: companyRows.length,
  };
}

const pct = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(1)}%`);
const usd = (v: number | null) => (v === null ? "n/a" : `$${v < 0.01 ? v.toFixed(6) : v.toFixed(4)}`);
const SHORT: Record<Label, string> = {
  APPLIED: "APP",
  OA_INVITE: "OA",
  INTERVIEW: "INT",
  REJECTION: "REJ",
  OFFER: "OFF",
  NOT_RECRUITING: "NOT",
};

/** Markdown report. Aggregates only, no email content: safe to share or commit. */
export function formatReport(
  m: EvalMetrics,
  meta: { dataset: string; mode: string; model: string | null; emailsPerUser?: number },
): string {
  const lines = [
    "# AutoTrack classifier eval",
    "",
    `- Dataset: ${meta.dataset} (${m.total} labeled emails)`,
    `- Mode: ${meta.mode}${meta.model ? ` (${meta.model})` : ""}`,
    "",
    "## Summary",
    "",
    "| Metric | Value |",
    "|---|---|",
    `| Accuracy | ${pct(m.accuracy)} |`,
    `| Auto-apply precision (board changes without review) | ${pct(m.autoApplyPrecision)} |`,
    `| Auto-applied | ${pct(m.autoApplyRate)} |`,
    `| Sent to review | ${pct(m.reviewRate)} |`,
    `| Decided by rules / LLM | ${pct(m.rulesShare)} / ${pct(m.llmShare)} |`,
    `| LLM calls | ${m.llmCalls} |`,
    `| LLM cost: total / per email / per call | ${usd(m.totalCostUsd)} / ${usd(m.costPerEmailUsd)} / ${usd(m.costPerLlmCallUsd)} |`,
  ];
  if (meta.emailsPerUser) {
    lines.push(
      `| Projected LLM cost per user (${meta.emailsPerUser} emails in a 90-day scan) | ${usd(m.costPerEmailUsd * meta.emailsPerUser)} |`,
    );
  }
  if (m.companyLabeled) lines.push(`| Company correct (${m.companyLabeled} labeled) | ${pct(m.companyAccuracy)} |`);

  lines.push("", "## Per class", "", "| Label | Precision | Recall | F1 | Support |", "|---|---|---|---|---|");
  for (const label of ALL_LABELS) {
    const c = m.perClass[label];
    lines.push(`| ${label} | ${pct(c.precision)} | ${pct(c.recall)} | ${pct(c.f1)} | ${c.support} |`);
  }

  lines.push(
    "",
    "## Confusion matrix (rows: true label, columns: predicted)",
    "",
    `| | ${ALL_LABELS.map((l) => SHORT[l]).join(" | ")} |`,
    `|---|${ALL_LABELS.map(() => "---").join("|")}|`,
  );
  for (const e of ALL_LABELS) lines.push(`| **${SHORT[e]}** | ${ALL_LABELS.map((p) => m.confusion[e][p]).join(" | ")} |`);
  return `${lines.join("\n")}\n`;
}
