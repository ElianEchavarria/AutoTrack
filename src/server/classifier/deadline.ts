/**
 * Deadline / appointment extraction for OA and interview emails.
 *
 * Handles: "within 7 days", "by December 15, 2026 at 11:59 PM ET",
 * "scheduled for Tuesday, Dec 8 at 2:00 PM PT", "before 12/04/2026".
 * A date with no time means end of that day in the user's time zone.
 * Anything outside (receivedAt, receivedAt + 60 days] is rejected as a misparse.
 */

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
};
const MONTH_RE = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, fourteen: 14 };
const ZONES: Record<string, string> = {
  et: "America/New_York", est: "America/New_York", edt: "America/New_York",
  ct: "America/Chicago", cst: "America/Chicago", cdt: "America/Chicago",
  mt: "America/Denver", mst: "America/Denver", mdt: "America/Denver",
  pt: "America/Los_Angeles", pst: "America/Los_Angeles", pdt: "America/Los_Angeles",
  utc: "UTC", gmt: "UTC",
};

const TRIGGER = String.raw`(?:by|before|until|no later than|due(?: date)?|deadline|expires?|expiration|expiring|closes?|scheduled (?:for|on)|confirmed for|booked for|is on|will be on|on)`;
const TIME = String.raw`(?:,?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?)?(?:\s*\(?\b(et|est|edt|ct|cst|cdt|mt|mst|mdt|pt|pst|pdt|utc|gmt)\b\)?)?`;

const ABSOLUTE = new RegExp(String.raw`\b${TRIGGER}\b[^.\n]{0,40}?\b${MONTH_RE}\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?${TIME}`, "g");
const NUMERIC = new RegExp(String.raw`\b${TRIGGER}\b[^.\n]{0,40}?\b(\d{1,2})/(\d{1,2})(?:/(\d{2,4}))?${TIME}`, "g");
const RELATIVE = /\bwithin (?:the next )?(\d{1,2}|one|two|three|four|five|six|seven|ten|fourteen) (business |calendar )?(days?|hours?)\b/;

const MAX_HORIZON_MS = 60 * 24 * 3600 * 1000;

function offsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute")) - Math.floor(utcMs / 60_000) * 60_000;
}

/** Wall-clock time in `timeZone` -> UTC instant (DST-aware, no dependencies). */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(year, month, day, hour, minute);
  try {
    const first = offsetMs(guess, timeZone);
    const second = offsetMs(guess - first, timeZone);
    return new Date(guess - second);
  } catch {
    return new Date(guess); // unknown zone: treat as UTC
  }
}

function yearIn(date: Date, timeZone: string): number {
  try {
    return Number(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric" }).format(date));
  } catch {
    return date.getUTCFullYear();
  }
}

function to24h(hour: number, meridiem: string | undefined): number {
  const m = meridiem?.replace(/\./g, "");
  if (m === "pm" && hour < 12) return hour + 12;
  if (m === "am" && hour === 12) return 0;
  if (!m && hour >= 1 && hour <= 7) return hour + 12; // "at 2:00" in a recruiting email means 2 PM
  return hour;
}

function addBusinessDays(from: Date, days: number): Date {
  const d = new Date(from);
  let added = 0;
  while (added < days) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) added++;
  }
  return d;
}

export function extractDeadline(text: string, receivedAt: Date, timeZone = "UTC"): Date | null {
  const lc = text.toLowerCase();
  const candidates: Date[] = [];

  const build = (year: number | null, month: number, day: number, hour?: string, minute?: string, meridiem?: string, zone?: string) => {
    if (month < 0 || month > 11 || day < 1 || day > 31) return;
    const tz = (zone && ZONES[zone]) || timeZone;
    let y = year ?? yearIn(receivedAt, tz);
    const h = hour ? to24h(Number(hour), meridiem) : 23;
    const min = hour ? Number(minute ?? 0) : 59;
    let date = zonedTimeToUtc(y, month, day, h, min, tz);
    if (year === null && date.getTime() < receivedAt.getTime() - 24 * 3600 * 1000) {
      y += 1; // "by January 5" in a December email
      date = zonedTimeToUtc(y, month, day, h, min, tz);
    }
    candidates.push(date);
  };

  for (const m of lc.matchAll(ABSOLUTE)) {
    const month = MONTHS[m[1]!.slice(0, m[1]!.startsWith("sept") ? 4 : 3)];
    if (month !== undefined) build(m[3] ? Number(m[3]) : null, month, Number(m[2]), m[4], m[5], m[6], m[7]);
  }
  for (const m of lc.matchAll(NUMERIC)) {
    const year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
    build(year, Number(m[1]) - 1, Number(m[2]), m[4], m[5], m[6], m[7]); // US order: MM/DD
  }

  const rel = RELATIVE.exec(lc);
  if (rel) {
    const n = NUMBER_WORDS[rel[1]!] ?? Number(rel[1]);
    if (rel[3]!.startsWith("hour")) candidates.push(new Date(receivedAt.getTime() + n * 3600 * 1000));
    else if (rel[2]?.startsWith("business")) candidates.push(addBusinessDays(receivedAt, n));
    else candidates.push(new Date(receivedAt.getTime() + n * 24 * 3600 * 1000));
  }

  const valid = candidates
    .filter((d) => !Number.isNaN(d.getTime()))
    .filter((d) => d.getTime() > receivedAt.getTime() && d.getTime() - receivedAt.getTime() <= MAX_HORIZON_MS)
    .sort((a, b) => a.getTime() - b.getTime());
  return valid[0] ?? null;
}
