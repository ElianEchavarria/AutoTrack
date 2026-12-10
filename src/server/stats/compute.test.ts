import { describe, expect, it } from "vitest";
import { computeStats, median, weekStart, type StatsApplication, type StatsEvent } from "./compute";

const NOW = new Date("2026-12-09T12:00:00Z"); // a Wednesday
const day = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const auto = (toStatus: StatsEvent["toStatus"], daysAgo: number): StatsEvent => ({ toStatus, source: "AUTO", occurredAt: day(daysAgo) });

function app(appliedDaysAgo: number, events: StatsEvent[], status = events.at(-1)?.toStatus ?? "APPLIED"): StatsApplication {
  return { status, appliedAt: day(appliedDaysAgo), createdAt: day(appliedDaysAgo), events: [auto("APPLIED", appliedDaysAgo), ...events] };
}

describe("computeStats", () => {
  const apps = [
    app(40, [auto("OA", 30), auto("INTERVIEW", 20), auto("OFFER", 10)]), // full funnel
    app(30, [auto("OA", 25), auto("REJECTED", 15)]), // rejected after OA
    app(25, [auto("REJECTED", 20)]), // rejected straight away
    app(30, []), // silent for 30 days
    app(3, []), // too new to count for response rate
  ];
  const s = computeStats(apps, NOW);

  it("computes the response rate over applications old enough to have heard back", () => {
    expect(s.eligibleForResponse).toBe(4);
    expect(s.responded).toBe(3);
    expect(s.responseRate).toBe(0.75);
  });

  it("builds a funnel where each stage counts everything that reached it or beyond", () => {
    expect(s.funnel.map((f) => [f.stage, f.count])).toEqual([
      ["APPLIED", 5],
      ["OA", 2],
      ["INTERVIEW", 1],
      ["OFFER", 1],
    ]);
    expect(s.interviewRate).toBe(0.2);
    expect(s.offers).toBe(1);
  });

  it("measures median days per stage from email events", () => {
    const byLabel = Object.fromEntries(s.durations.map((d) => [d.label, [d.medianDays, d.n]]));
    expect(byLabel["Applied → first reply"]).toEqual([5, 3]); // 10, 5, 5
    expect(byLabel["Applied → online assessment"]).toEqual([7.5, 2]); // 10, 5
    expect(byLabel["Online assessment → interview"]).toEqual([10, 1]);
    expect(byLabel["Interview → offer"]).toEqual([10, 1]);
    expect(byLabel["Applied → rejection"]).toEqual([10, 2]); // 15, 5
  });

  it("doesn't measure from applied when the first email we have is the reply", () => {
    const onlyRejection: StatsApplication = { status: "REJECTED", appliedAt: day(5), createdAt: day(5), events: [auto("REJECTED", 5)] };
    expect(computeStats([onlyRejection], NOW).durations[0]).toMatchObject({ n: 0, medianDays: null });
  });

  it("counts applications with no reply in 21+ days", () => {
    expect(s.noResponse21).toBe(1);
  });

  it("ignores manual moves for durations but counts them as reaching a stage", () => {
    const dragged = app(20, [{ toStatus: "INTERVIEW", source: "MANUAL", occurredAt: day(1) }]);
    const r = computeStats([dragged], NOW);
    expect(r.funnel.find((f) => f.stage === "INTERVIEW")?.count).toBe(1);
    expect(r.durations.every((d) => d.n === 0)).toBe(true);
  });

  it("buckets applications into the last 12 weeks, starting Monday", () => {
    expect(s.weekly).toHaveLength(12);
    // "3 days ago" is Sunday Dec 6, so it lands in the week of Nov 30, not this week.
    expect(s.weekly.at(-1)).toEqual({ weekStart: "2026-12-07", count: 0 });
    expect(s.weekly.at(-2)).toEqual({ weekStart: "2026-11-30", count: 1 });
  });

  it("handles an empty board", () => {
    const empty = computeStats([], NOW);
    expect(empty).toMatchObject({ total: 0, responseRate: null, interviewRate: null, offers: 0 });
    expect(empty.funnel.every((f) => f.share === 0)).toBe(true);
  });
});

describe("helpers", () => {
  it("median handles odd, even and empty", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
  it("weekStart is the Monday", () => {
    expect(weekStart(new Date("2026-12-06T23:00:00Z")).toISOString()).toBe("2026-11-30T00:00:00.000Z"); // Sunday
    expect(weekStart(new Date("2026-12-07T00:00:00Z")).toISOString()).toBe("2026-12-07T00:00:00.000Z"); // Monday
  });
});
