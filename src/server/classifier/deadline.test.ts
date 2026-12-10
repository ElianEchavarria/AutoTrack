import { describe, expect, it } from "vitest";
import { extractDeadline, zonedTimeToUtc } from "./deadline";

const received = new Date("2026-12-01T15:00:00Z");
const iso = (text: string, tz = "America/New_York", at = received) => extractDeadline(text, at, tz)?.toISOString() ?? null;

describe("zonedTimeToUtc", () => {
  it("handles standard and daylight time", () => {
    expect(zonedTimeToUtc(2026, 11, 15, 23, 59, "America/New_York").toISOString()).toBe("2026-12-16T04:59:00.000Z");
    expect(zonedTimeToUtc(2026, 6, 15, 23, 59, "America/New_York").toISOString()).toBe("2026-07-16T03:59:00.000Z");
  });

  it("falls back to UTC for an unknown zone", () => {
    expect(zonedTimeToUtc(2026, 0, 1, 0, 0, "Not/AZone").toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("extractDeadline", () => {
  it("parses an explicit date, time and zone", () => {
    expect(iso("Complete the test by December 15, 2026 at 11:59 PM PT.")).toBe("2026-12-16T07:59:00.000Z");
  });

  it("uses end of day in the user's zone when there is no time", () => {
    expect(iso("Please submit before Dec 10.")).toBe("2026-12-11T04:59:00.000Z");
  });

  it("rolls a yearless date into next year when it would be in the past", () => {
    expect(iso("Please complete by January 5.")).toBe("2027-01-06T04:59:00.000Z");
  });

  it("supports relative deadlines, including business days", () => {
    expect(iso("You have access within 48 hours")).toBe("2026-12-03T15:00:00.000Z");
    expect(iso("Complete it within 3 business days", "UTC", new Date("2026-12-04T12:00:00Z"))).toBe("2026-12-09T12:00:00.000Z");
  });

  it("takes the earliest of several future dates", () => {
    expect(iso("Due December 20. Results are shared on December 30. The link expires on Dec 18.")).toBe("2026-12-19T04:59:00.000Z");
  });

  it("rejects past dates and dates absurdly far out", () => {
    expect(iso("You applied on November 3.")).toBeNull();
    expect(iso("The internship starts on June 8, 2027.")).toBeNull();
    expect(iso("No dates here at all")).toBeNull();
  });
});
