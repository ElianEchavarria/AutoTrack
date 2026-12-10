import { describe, expect, it } from "vitest";
import { parseFromHeader } from "@/server/gmail/mime";
import { FIXTURES, type LabeledEmail } from "./fixtures";
import { classifyWithRules } from "./rules";
import { AUTO_APPLY_THRESHOLD } from "./types";

function classify(f: LabeledEmail) {
  return classifyWithRules({
    from: parseFromHeader(f.from),
    subject: f.subject,
    text: f.body,
    receivedAt: new Date(f.receivedAt),
    hasListUnsubscribe: f.hasListUnsubscribe ?? false,
    timeZone: "America/New_York",
  });
}

describe("classifyWithRules on labeled fixtures", () => {
  it.each(FIXTURES.map((f) => [f.id, f] as const))("%s", (_id, fixture) => {
    const result = classify(fixture);
    const { expected } = fixture;

    expect(result.label).toBe(expected.label);
    expect(result.confidence >= AUTO_APPLY_THRESHOLD).toBe(expected.autoApply);
    if (expected.company !== undefined) expect(result.company).toBe(expected.company);
    if (expected.role !== undefined) expect(result.role).toBe(expected.role);
    if (expected.deadline !== undefined) expect(result.deadline?.toISOString()).toBe(expected.deadline);
  });
});

describe("classifyWithRules behavior", () => {
  const base = { from: parseFromHeader("Acme Recruiting <jobs@acme.com>"), receivedAt: new Date("2026-11-01T00:00:00Z") };

  it("ignores quoted history in replies", () => {
    const result = classifyWithRules({
      ...base,
      subject: "Re: Next steps",
      text: "Hi Alex, we'd like to invite you to an onsite interview next week.\n\nOn Mon, Oct 5, 2026 at 9:00 AM Acme <jobs@acme.com> wrote:\n> Unfortunately, we will not be moving forward at this time.",
    });
    expect(result.label).toBe("INTERVIEW");
  });

  it("drops confidence below the threshold when strong evidence conflicts", () => {
    const result = classifyWithRules({
      ...base,
      subject: "Your application",
      text: "We regret to inform you the role closed. We'd also like to invite you to an interview for another team.",
    });
    expect(result.label).toBe("REJECTION");
    expect(result.confidence).toBeLessThan(AUTO_APPLY_THRESHOLD);
  });

  it("only spends effort extracting fields for recruiting email", () => {
    const result = classifyWithRules({ ...base, from: parseFromHeader("a@b.com"), subject: "hey", text: "lunch?" });
    expect(result).toMatchObject({ label: "NOT_RECRUITING", company: null, role: null, deadline: null, rule: "no_signal" });
  });

  it("records which rule decided", () => {
    const result = classifyWithRules({ ...base, subject: "Hello", text: "We regret to inform you that we chose someone else." });
    expect(result.rule).toBe("rej.regret");
  });
});
