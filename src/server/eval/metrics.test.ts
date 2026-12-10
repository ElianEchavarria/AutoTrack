import { describe, expect, it } from "vitest";
import { computeMetrics, type EvalRow, formatReport } from "./metrics";

let seq = 0;
const row = (expected: EvalRow["expected"], predicted: EvalRow["predicted"], over: Partial<EvalRow> = {}): EvalRow => ({
  id: `r${seq++}`,
  expected,
  predicted,
  source: "RULES",
  autoApplied: predicted !== "NOT_RECRUITING",
  review: false,
  costUsd: 0,
  llmCalled: false,
  ...over,
});

describe("computeMetrics", () => {
  const rows = [
    row("APPLIED", "APPLIED"),
    row("APPLIED", "APPLIED"),
    row("APPLIED", "REJECTION", { source: "LLM", llmCalled: true, costUsd: 0.0002 }),
    row("REJECTION", "REJECTION"),
    row("NOT_RECRUITING", "NOT_RECRUITING", { autoApplied: false }),
    row("NOT_RECRUITING", "INTERVIEW", { autoApplied: false, review: true, source: "LLM", llmCalled: true, costUsd: 0.0004 }),
  ];
  const m = computeMetrics(rows);

  it("computes accuracy, per-class precision/recall and the confusion matrix", () => {
    expect(m.accuracy).toBeCloseTo(4 / 6);
    expect(m.perClass.APPLIED).toMatchObject({ precision: 1, recall: 2 / 3, support: 3 });
    expect(m.perClass.REJECTION).toMatchObject({ precision: 0.5, recall: 1, support: 1 });
    expect(m.perClass.OFFER).toMatchObject({ precision: null, recall: null, f1: null, support: 0 });
    expect(m.confusion.APPLIED.REJECTION).toBe(1);
    expect(m.confusion.NOT_RECRUITING.INTERVIEW).toBe(1);
  });

  it("reports routing share, auto-apply precision and LLM cost", () => {
    expect(m.rulesShare).toBeCloseTo(4 / 6);
    expect(m.llmShare).toBeCloseTo(2 / 6);
    expect(m.autoApplyPrecision).toBeCloseTo(3 / 4);
    expect(m.reviewRate).toBeCloseTo(1 / 6);
    expect(m.totalCostUsd).toBeCloseTo(0.0006);
    expect(m.costPerLlmCallUsd).toBeCloseTo(0.0003);
  });

  it("renders a markdown report with every label", () => {
    const report = formatReport(m, { dataset: "test", mode: "rules + LLM", model: "claude-haiku-5-5", emailsPerUser: 1000 });
    expect(report).toContain("| Accuracy | 66.7% |");
    expect(report).toContain("| **NOT** | 0 | 0 | 1 | 0 | 0 | 1 |");
    expect(report).toContain("Projected LLM cost per user (1000 emails");
  });
});
