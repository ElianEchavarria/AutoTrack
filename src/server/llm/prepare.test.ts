import { describe, expect, it } from "vitest";
import { MAX_LLM_BODY_CHARS, prepareForLlm, redact } from "./prepare";

const base = { receivedAt: new Date("2026-11-02T15:00:00Z") };

describe("redact", () => {
  it("replaces links, addresses, phone numbers, long ids and the owner's name", () => {
    const out = redact("Hi Alex Rivera, call (212) 555-0199 or mail jo@acme.com. Ref 48213977. https://acme.com/x?id=1", ["Alex Rivera"]);
    expect(out).toBe("Hi [candidate] [candidate], call [phone] or mail [email]. Ref [number]. [link]");
  });

  it("keeps years and short numbers, which carry meaning", () => {
    expect(redact("Summer 2027, 90 minutes")).toBe("Summer 2027, 90 minutes");
  });
});

describe("prepareForLlm", () => {
  it("drops quoted history and footers, and caps the body", () => {
    const body = `${"Thanks for applying to Acme. ".repeat(10)}\n\nOn Mon, Nov 2, 2026 at 9:00 AM Jo <jo@acme.com> wrote:\n> old thread`;
    const out = prepareForLlm({ ...base, from: { name: "Acme", address: "jobs@acme.com", domain: "acme.com" }, subject: "Thanks", text: body });
    expect(out.body).not.toContain("old thread");

    const withFooter = `${"x ".repeat(150)}\nUnsubscribe from these emails | Privacy Policy`;
    expect(prepareForLlm({ ...base, from: { name: null, address: "a@b.com", domain: "b.com" }, subject: "s", text: withFooter }).body).not.toMatch(/unsubscribe/i);

    const long = prepareForLlm({ ...base, from: { name: null, address: "a@b.com", domain: "b.com" }, subject: "s", text: "word ".repeat(2000) });
    expect(long.body.length).toBeLessThanOrEqual(MAX_LLM_BODY_CHARS);
  });

  it("keeps a platform mailbox (it names the company) but hides a person's mailbox", () => {
    const platform = prepareForLlm({ ...base, from: { name: null, address: "att@myworkday.com", domain: "myworkday.com" }, subject: "s", text: "" });
    expect(platform.sender).toBe("att@myworkday.com");
    const person = prepareForLlm({ ...base, from: { name: "Jordan Lee", address: "jordan.lee@acme.com", domain: "acme.com" }, subject: "s", text: "" });
    expect(person.sender).toBe("Jordan Lee <…@acme.com>");
  });
});
