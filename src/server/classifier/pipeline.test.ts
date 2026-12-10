import { describe, expect, it, vi } from "vitest";
import type { LlmClassifier, LlmOutcome } from "@/server/llm/classify";
import { classifyEmail, mergeLlm, needsLlm } from "./pipeline";
import { classifyWithRules } from "./rules";
import type { ClassifierInput } from "./types";

const receivedAt = new Date("2026-11-02T15:00:00Z");
const usage = { model: "test-model", inputTokens: 500, outputTokens: 40, costUsd: 0.00007 };

const confident: ClassifierInput = {
  from: { name: "Stripe", address: "no-reply@greenhouse.io", domain: "greenhouse.io" },
  subject: "Thank you for applying to Stripe",
  text: "We have received your application for the Software Engineering Intern role.",
  receivedAt,
};
const unsure: ClassifierInput = {
  from: { name: "Acme Careers", address: "hello@acme.com", domain: "acme.com" },
  subject: "Quick update",
  text: "We would like to move you forward to the next round of our process.",
  receivedAt,
};

function fakeLlm(outcome: LlmOutcome): LlmClassifier & { classify: ReturnType<typeof vi.fn> } {
  return { model: "test-model", classify: vi.fn(async () => outcome) };
}

describe("needsLlm", () => {
  it("skips confident results and sends unsure or company-less ones", () => {
    expect(needsLlm(classifyWithRules(confident))).toBe(false);
    expect(needsLlm(classifyWithRules(unsure))).toBe(true);
    expect(needsLlm({ ...classifyWithRules(confident), company: null })).toBe(true);
  });
});

describe("classifyEmail", () => {
  it("never calls the LLM when the rules are confident", async () => {
    const llm = fakeLlm({ ok: false, reason: "error", usage: null });
    const out = await classifyEmail(confident, { llm });
    expect(out).toMatchObject({ source: "RULES", llmSkipped: "not_needed", usage: null });
    expect(llm.classify).not.toHaveBeenCalled();
  });

  it("uses the LLM's label and keeps its usage for cost tracking", async () => {
    const llm = fakeLlm({ ok: true, usage, classification: { label: "INTERVIEW", confidence: 0.9, company: "Acme Inc.", role: "Data Intern", deadline: null } });
    const out = await classifyEmail(unsure, { llm });
    expect(out.source).toBe("LLM");
    expect(out.usage).toEqual(usage);
    expect(out.result).toMatchObject({ label: "INTERVIEW", confidence: 0.9, company: "Acme", role: "Data Intern" });
    expect(out.result.rule).toMatch(/^llm:test-model \(rules: /);
  });

  it("falls back to the rules result when the LLM fails, over budget, or is absent", async () => {
    const failed = await classifyEmail(unsure, { llm: fakeLlm({ ok: false, reason: "refused", usage }) });
    expect(failed).toMatchObject({ source: "RULES", llmSkipped: "refused", usage });

    const llm = fakeLlm({ ok: false, reason: "error", usage: null });
    expect(await classifyEmail(unsure, { llm, llmAllowed: () => false })).toMatchObject({ source: "RULES", llmSkipped: "over_budget" });
    expect(llm.classify).not.toHaveBeenCalled();

    expect(await classifyEmail(unsure, { llm: null })).toMatchObject({ llmSkipped: "no_llm" });
  });

  it("sends the redacted email, not the raw one", async () => {
    const llm = fakeLlm({ ok: false, reason: "error", usage: null });
    await classifyEmail({ ...unsure, text: "Hi Alex, about your application: reply to sam@acme.com", selfNames: ["Alex"] }, { llm });
    const sent = llm.classify.mock.calls[0]![0] as { body: string };
    expect(sent.body).toBe("Hi [candidate], about your application: reply to [email]");
  });
});

describe("mergeLlm", () => {
  const rules = classifyWithRules(unsure);

  it("clears extracted fields when the LLM says it isn't recruiting", () => {
    const merged = mergeLlm({ ...rules, company: "Acme" }, { label: "NOT_RECRUITING", confidence: 0.95, company: "Acme", role: null, deadline: null }, "m", receivedAt);
    expect(merged).toMatchObject({ label: "NOT_RECRUITING", company: null, role: null, deadline: null });
  });

  it("accepts an LLM deadline only within a plausible window", () => {
    const at = (deadline: string) => mergeLlm(rules, { label: "OA_INVITE", confidence: 0.9, company: "Acme", role: null, deadline }, "m", receivedAt).deadline;
    expect(at("2026-11-09T23:59:00-05:00")?.toISOString()).toBe("2026-11-10T04:59:00.000Z");
    expect(at("2025-01-01T00:00:00Z")).toBeNull(); // in the past
    expect(at("not a date")).toBeNull();
  });
});
