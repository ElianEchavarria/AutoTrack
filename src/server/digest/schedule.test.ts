import { describe, expect, it } from "vitest";
import { digestWeekDue, isoWeekKey, localParts } from "./schedule";

describe("isoWeekKey", () => {
  it.each([
    [2026, 12, 7, "2026-W50"],
    [2026, 1, 1, "2026-W01"], // Thursday
    [2027, 1, 1, "2026-W53"], // Friday: belongs to the last week of 2026
    [2024, 12, 30, "2025-W01"], // Monday: belongs to the first week of 2025
  ])("%i-%i-%i -> %s", (y, m, d, expected) => {
    expect(isoWeekKey(y, m, d)).toBe(expected);
  });
});

describe("digestWeekDue", () => {
  // Monday 2026-12-07, 13:30 UTC = 08:30 in New York, 05:30 in Los Angeles.
  const mondayMorningNY = new Date("2026-12-07T13:30:00Z");

  it("is due on the user's local Monday from 8:00", () => {
    expect(digestWeekDue(mondayMorningNY, "America/New_York", null)).toBe("2026-W50");
    expect(digestWeekDue(mondayMorningNY, "America/Los_Angeles", null)).toBeNull();
  });

  it("is sent once per week", () => {
    expect(digestWeekDue(mondayMorningNY, "America/New_York", "2026-W50")).toBeNull();
    expect(digestWeekDue(mondayMorningNY, "America/New_York", "2026-W49")).toBe("2026-W50");
  });

  it("uses the local date, not the UTC date", () => {
    // Sunday 23:30 UTC is already Monday 08:30 in Tokyo.
    expect(digestWeekDue(new Date("2026-12-06T23:30:00Z"), "Asia/Tokyo", null)).toBe("2026-W50");
    expect(digestWeekDue(new Date("2026-12-06T23:30:00Z"), "UTC", null)).toBeNull();
  });

  it("is not due on other days", () => {
    expect(digestWeekDue(new Date("2026-12-08T13:30:00Z"), "America/New_York", null)).toBeNull();
  });

  it("falls back to UTC for an unknown zone instead of throwing", () => {
    expect(localParts(new Date("2026-12-07T09:00:00Z"), "Not/AZone")).toMatchObject({ weekday: 1, hour: 9 });
  });
});
