import { describe, expect, it } from "vitest";
import { extractBodyText, htmlToText, parseFromHeader, parseGmailMessage } from "./mime";
import type { GmailMessage } from "./types";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

describe("parseFromHeader", () => {
  it.each([
    ['"Citadel Recruiting" <no-reply@greenhouse.io>', { name: "Citadel Recruiting", address: "no-reply@greenhouse.io", domain: "greenhouse.io" }],
    ["Stripe <No-Reply@Hire.Lever.co>", { name: "Stripe", address: "no-reply@hire.lever.co", domain: "hire.lever.co" }],
    ["jobs@example.com", { name: null, address: "jobs@example.com", domain: "example.com" }],
    ["", { name: null, address: "", domain: "" }],
  ])("%s", (header, expected) => {
    expect(parseFromHeader(header)).toEqual(expected);
  });
});

describe("htmlToText", () => {
  it("drops markup, scripts and styles, keeps line structure, decodes entities", () => {
    const html = `<html><head><style>p{color:red}</style></head><body><p>Hi&nbsp;there,</p><p>We&rsquo;re pleased &amp; excited.</p><script>track()</script><br>Thanks</body></html>`;
    expect(htmlToText(html)).toBe("Hi there,\nWe’re pleased & excited.\nThanks");
  });
});

describe("extractBodyText", () => {
  it("prefers text/plain inside multipart/alternative", () => {
    const text = extractBodyText({
      mimeType: "multipart/alternative",
      parts: [
        { mimeType: "text/plain", body: { data: b64("plain version") } },
        { mimeType: "text/html", body: { data: b64("<p>html version</p>") } },
      ],
    });
    expect(text).toBe("plain version");
  });

  it("falls back to html and ignores attachments", () => {
    const text = extractBodyText({
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "text/html", body: { data: b64("<b>Offer</b> details") } },
        { mimeType: "text/plain", filename: "offer.txt", body: { data: b64("attachment body") } },
      ],
    });
    expect(text).toBe("Offer details");
  });
});

describe("parseGmailMessage", () => {
  it("uses internalDate for receivedAt and detects List-Unsubscribe", () => {
    const msg: GmailMessage = {
      id: "m1",
      threadId: "t1",
      internalDate: "1733700000000",
      payload: {
        mimeType: "text/plain",
        headers: [
          { name: "From", value: "Jane Street <recruiting@janestreet.com>" },
          { name: "subject", value: "  Interview invitation " },
          { name: "List-Unsubscribe", value: "<mailto:x@y.com>" },
        ],
        body: { data: b64("Body") },
      },
    };
    const parsed = parseGmailMessage(msg);
    expect(parsed.receivedAt.getTime()).toBe(1733700000000);
    expect(parsed.subject).toBe("Interview invitation");
    expect(parsed.from.domain).toBe("janestreet.com");
    expect(parsed.hasListUnsubscribe).toBe(true);
    expect(parsed.text).toBe("Body");
  });
});
