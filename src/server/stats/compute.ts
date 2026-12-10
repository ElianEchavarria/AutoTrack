import type { ApplicationStatus, ChangeSource } from "@/generated/prisma/enums";

/**
 * Pipeline statistics, computed from the event log. Pure: the page loads rows, this
 * turns them into numbers, and the tests pin the definitions down.
 *
 * Definitions (shown on the page too, because a rate is only as honest as its denominator):
 *  - "Responded": any status after Applied (an OA, interview, offer or rejection).
 *  - Response rate counts only applications at least RESPONSE_GRACE_DAYS old: one sent
 *    yesterday hasn't had a chance to get a reply, and would drag the rate down.
 *  - "Reached" a stage: ever had that stage or a later one (OA < Interview < Offer),
 *    by email or by your own drag. A rejection doesn't count as reaching anything.
 *  - Durations use email (AUTO) events only, at the time the email arrived: a manual drag
 *    records when you moved the card, not when it happened. "From applied" durations need
 *    an actual confirmation email: when the first email we have is the rejection itself,
 *    there's no start time to measure from.
 */

export const RESPONSE_GRACE_DAYS = 7;
export const NO_RESPONSE_DAYS = 21;
const DAY_MS = 86_400_000;

export interface StatsEvent {
  toStatus: ApplicationStatus;
  source: ChangeSource;
  occurredAt: Date;
}

export interface StatsApplication {
  status: ApplicationStatus;
  appliedAt: Date | null;
  createdAt: Date;
  events: StatsEvent[];
}

export interface FunnelStage {
  stage: "APPLIED" | "OA" | "INTERVIEW" | "OFFER";
  label: string;
  count: number;
  /** Share of all applications. */
  share: number;
}

export interface StageDuration {
  label: string;
  /** Median days, or null when there's no data. */
  medianDays: number | null;
  n: number;
}

export interface WeekBucket {
  /** Monday of the week, as YYYY-MM-DD (UTC). */
  weekStart: string;
  count: number;
}

export interface PipelineStats {
  total: number;
  eligibleForResponse: number;
  responded: number;
  responseRate: number | null;
  interviewRate: number | null;
  offers: number;
  noResponse21: number;
  funnel: FunnelStage[];
  durations: StageDuration[];
  weekly: WeekBucket[];
}

const REACH_RANK: Partial<Record<ApplicationStatus, number>> = { APPLIED: 0, OA: 1, INTERVIEW: 2, OFFER: 3 };

function startedAt(app: StatsApplication): Date {
  return app.appliedAt ?? app.createdAt;
}

/** Highest funnel rank this application ever reached (0 = only applied). */
function reachedRank(app: StatsApplication): number {
  let rank = 0;
  for (const e of app.events) rank = Math.max(rank, REACH_RANK[e.toStatus] ?? 0);
  return Math.max(rank, REACH_RANK[app.status] ?? 0);
}

function responded(app: StatsApplication): boolean {
  return app.status !== "APPLIED" || app.events.some((e) => e.toStatus !== "APPLIED");
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** First email event reaching any of `statuses`, as a time. */
function firstAuto(app: StatsApplication, statuses: readonly ApplicationStatus[]): Date | null {
  let best: Date | null = null;
  for (const e of app.events) {
    if (e.source === "AUTO" && statuses.includes(e.toStatus) && (!best || e.occurredAt < best)) best = e.occurredAt;
  }
  return best;
}

function days(from: Date | null, to: Date | null): number | null {
  if (!from || !to) return null;
  const d = (to.getTime() - from.getTime()) / DAY_MS;
  return d >= 0 ? d : null; // out-of-order data (e.g. an OA email before the confirmation) is skipped
}

function durationOf(label: string, apps: readonly StatsApplication[], pick: (a: StatsApplication) => number | null): StageDuration {
  const values = apps.map(pick).filter((v): v is number => v !== null);
  return { label, medianDays: median(values), n: values.length };
}

/** Monday 00:00 UTC of the week containing `date`. */
export function weekStart(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
}

export function computeStats(apps: readonly StatsApplication[], now: Date, weeks = 12): PipelineStats {
  const eligible = apps.filter((a) => now.getTime() - startedAt(a).getTime() >= RESPONSE_GRACE_DAYS * DAY_MS);
  const respondedCount = eligible.filter(responded).length;
  const ranks = apps.map(reachedRank);
  const countAtLeast = (r: number) => ranks.filter((x) => x >= r).length;
  const total = apps.length;

  const funnel: FunnelStage[] = (
    [
      ["APPLIED", "Applied", 0],
      ["OA", "Online assessment", 1],
      ["INTERVIEW", "Interview", 2],
      ["OFFER", "Offer", 3],
    ] as const
  ).map(([stage, label, rank]) => {
    const count = countAtLeast(rank);
    return { stage, label, count, share: total ? count / total : 0 };
  });

  const durations = [
    durationOf("Applied → first reply", apps, (a) => days(firstAuto(a, ["APPLIED"]), firstAuto(a, ["OA", "INTERVIEW", "OFFER", "REJECTED"]))),
    durationOf("Applied → online assessment", apps, (a) => days(firstAuto(a, ["APPLIED"]), firstAuto(a, ["OA"]))),
    durationOf("Online assessment → interview", apps, (a) => days(firstAuto(a, ["OA"]), firstAuto(a, ["INTERVIEW"]))),
    durationOf("Interview → offer", apps, (a) => days(firstAuto(a, ["INTERVIEW"]), firstAuto(a, ["OFFER"]))),
    durationOf("Applied → rejection", apps, (a) => days(firstAuto(a, ["APPLIED"]), firstAuto(a, ["REJECTED"]))),
  ];

  const thisWeek = weekStart(now);
  const weekly: WeekBucket[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = new Date(thisWeek.getTime() - i * 7 * DAY_MS);
    weekly.push({ weekStart: start.toISOString().slice(0, 10), count: 0 });
  }
  const firstWeek = new Date(`${weekly[0]!.weekStart}T00:00:00Z`).getTime();
  for (const a of apps) {
    if (!a.appliedAt) continue;
    const idx = Math.floor((weekStart(a.appliedAt).getTime() - firstWeek) / (7 * DAY_MS));
    if (idx >= 0 && idx < weekly.length) weekly[idx]!.count++;
  }

  const silentSince = now.getTime() - NO_RESPONSE_DAYS * DAY_MS;
  return {
    total,
    eligibleForResponse: eligible.length,
    responded: respondedCount,
    responseRate: eligible.length ? respondedCount / eligible.length : null,
    interviewRate: total ? countAtLeast(2) / total : null,
    offers: countAtLeast(3),
    noResponse21: apps.filter((a) => a.status === "APPLIED" && !responded(a) && startedAt(a).getTime() <= silentSince).length,
    funnel,
    durations,
    weekly,
  };
}
