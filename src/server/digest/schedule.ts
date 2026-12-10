/** The digest goes out on Monday at or after this local hour. */
export const DIGEST_HOUR = 8;

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  /** ISO weekday: Monday = 1 ... Sunday = 7. */
  weekday: number;
  hour: number;
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Wall-clock parts of `date` in `timeZone` (UTC if the zone is unknown). */
export function localParts(date: Date, timeZone: string): LocalParts {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: isValidTimeZone(timeZone) ? timeZone : "UTC",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: WEEKDAYS[parts.weekday ?? "Mon"] ?? 1,
    hour: Number(parts.hour),
  };
}

/** ISO-8601 week key of a calendar date, e.g. "2026-W50". */
export function isoWeekKey(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day));
  const weekday = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - weekday); // the Thursday of this week decides the year
  const weekYear = d.getUTCFullYear();
  const week = Math.ceil(((d.getTime() - Date.UTC(weekYear, 0, 1)) / 86_400_000 + 1) / 7);
  return `${weekYear}-W${String(week).padStart(2, "0")}`;
}

/**
 * The week to send a digest for, or null if it isn't time. The hourly sweep calls this
 * for every user: due on the user's local Monday from 8:00, once per ISO week. "From 8:00"
 * rather than "at 8:00" means a worker that was down at 8 still sends at 9.
 */
export function digestWeekDue(now: Date, timeZone: string, lastDigestWeek: string | null): string | null {
  const p = localParts(now, timeZone);
  if (p.weekday !== 1 || p.hour < DIGEST_HOUR) return null;
  const week = isoWeekKey(p.year, p.month, p.day);
  return week === lastDigestWeek ? null : week;
}
