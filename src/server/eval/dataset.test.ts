import { describe, expect, it } from "vitest";
import { joinLabels, parseCsv, parseLabel, toCsv } from "./dataset";

describe("csv", () => {
  it("round-trips quotes, commas and newlines", () => {
    const rows = [
      ["id", "subject"],
      ["a1", 'He said "hi", then\nleft'],
    ];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it("handles CRLF from spreadsheet exports", () => {
    expect(parseCsv("id,label\r\na,offer\r\n")).toEqual([
      ["id", "label"],
      ["a", "offer"],
    ]);
  });
});

describe("parseLabel", () => {
  it.each([
    ["OFFER", "OFFER"],
    ["rejected", "REJECTION"],
    ["oa", "OA_INVITE"],
    ["Not recruiting", "NOT_RECRUITING"],
    ["", null],
    ["maybe", null],
  ])("%s -> %s", (raw, expected) => {
    expect(parseLabel(raw)).toBe(expected);
  });
});

describe("joinLabels", () => {
  const emails = [
    { id: "a", from: "x <x@a.com>", subject: "s", body: "b", receivedAt: "2026-10-01T00:00:00Z" },
    { id: "b", from: "y <y@b.com>", subject: "s", body: "b", receivedAt: "2026-10-01T00:00:00Z" },
  ];

  it("joins by id, skips blank labels and reports every problem", () => {
    const csv = "id,suggestion,label,company\na,APPLIED,interview,Acme\nb,APPLIED,,\nc,APPLIED,offer,\na,APPLIED,maybe,\n";
    const out = joinLabels(emails, csv);
    expect(out.examples).toEqual([{ ...emails[0], label: "INTERVIEW", company: "Acme", role: null }]);
    expect(out.unlabeled).toBe(1);
    expect(out.problems).toEqual([
      "labels.csv line 4: no email with id c in emails.jsonl",
      'labels.csv line 5: unknown label "maybe" (use APPLIED, OA_INVITE, INTERVIEW, REJECTION, OFFER, NOT_RECRUITING)',
    ]);
  });
});
