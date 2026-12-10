import type { ReminderKind } from "@/generated/prisma/enums";

/**
 * Email templates as plain functions returning { subject, html, text }. Every value that
 * came from an email (company, role) is escaped: a company name like "<script>" from a
 * hostile sender must render as text in the user's inbox.
 */

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function formatWhen(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(date);
}

function formatDay(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(date);
}

/** "in 23 hours" / "in 2 days", rounded the way a person would say it. */
export function relativeHours(due: Date, now: Date): string {
  const hours = Math.max(0, Math.round((due.getTime() - now.getTime()) / 3_600_000));
  if (hours < 36) return `in ${hours} hour${hours === 1 ? "" : "s"}`;
  return `in ${Math.round(hours / 24)} days`;
}

function layout(title: string, body: string, appUrl: string, footer: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;background:#f6f6f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b">
<div style="max-width:560px;margin:0 auto;padding:24px">
<div style="font-weight:600;font-size:15px;margin-bottom:16px">AutoTrack</div>
<div style="background:#fff;border:1px solid #e4e4e7;border-radius:12px;padding:24px">${body}</div>
<p style="font-size:12px;color:#71717a;margin-top:16px">${footer} <a href="${appUrl}/settings" style="color:#71717a">Notification settings</a></p>
</div></body></html>`;
}

const button = (href: string, label: string) =>
  `<a href="${href}" style="display:inline-block;background:#18181b;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px">${escapeHtml(label)}</a>`;

// ---------------------------------------------------------------------------
// Reminder
// ---------------------------------------------------------------------------

export interface ReminderEmailData {
  kind: ReminderKind;
  company: string;
  role: string;
  dueAt: Date;
  now: Date;
  timeZone: string;
  appUrl: string;
}

export function renderReminder(d: ReminderEmailData): RenderedEmail {
  const what = d.kind === "OA_DEADLINE" ? "Online assessment due" : "Interview";
  const when = formatWhen(d.dueAt, d.timeZone);
  const rel = relativeHours(d.dueAt, d.now);
  const roleSuffix = d.role === "Unknown role" ? "" : ` (${d.role})`;
  const subject = `${what} ${rel}: ${d.company}${roleSuffix}`;
  const footer = "You're getting this because AutoTrack found this date in a recruiting email.";

  const html = layout(
    subject,
    `<p style="margin:0 0 4px;font-size:13px;color:#71717a">${escapeHtml(what)} ${escapeHtml(rel)}</p>
<h1 style="margin:0 0 4px;font-size:20px">${escapeHtml(d.company)}</h1>
<p style="margin:0 0 16px;color:#52525b">${escapeHtml(d.role)}</p>
<p style="margin:0 0 20px"><strong>${escapeHtml(when)}</strong></p>
<p style="margin:0 0 20px;font-size:13px;color:#71717a">Dates are read from the email automatically. Check the original email for the exact time.</p>
${button(`${d.appUrl}/board`, "Open your board")}`,
    d.appUrl,
    footer,
  );
  const text = `${what} ${rel}\n\n${d.company}\n${d.role}\n${when}\n\nDates are read from the email automatically. Check the original email for the exact time.\n\nBoard: ${d.appUrl}/board\nNotification settings: ${d.appUrl}/settings`;
  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// Weekly digest
// ---------------------------------------------------------------------------

export interface DigestItem {
  company: string;
  role: string;
  date: Date | null;
}

export interface DigestData {
  timeZone: string;
  appUrl: string;
  now: Date;
  appliedThisWeek: DigestItem[];
  /** date = OA deadline, if known. */
  pendingOAs: DigestItem[];
  /** date = interview time. */
  upcomingInterviews: DigestItem[];
  /** date = last email from them (or when you applied). */
  noResponse: DigestItem[];
  reviewCount: number;
}

const MAX_ROWS = 10;

export function digestIsEmpty(d: DigestData): boolean {
  return (
    d.appliedThisWeek.length + d.pendingOAs.length + d.upcomingInterviews.length + d.noResponse.length === 0 && d.reviewCount === 0
  );
}

export function renderDigest(d: DigestData): RenderedEmail {
  const n = d.appliedThisWeek.length;
  const subject = `Your week: ${n} application${n === 1 ? "" : "s"} sent, ${d.pendingOAs.length} OA${d.pendingOAs.length === 1 ? "" : "s"} pending`;
  const daysAgo = (date: Date | null) => (date ? Math.floor((d.now.getTime() - date.getTime()) / 86_400_000) : null);

  const sections: { title: string; empty: string; items: DigestItem[]; detail: (i: DigestItem) => string }[] = [
    {
      title: `Applications sent this week (${n})`,
      empty: "None this week.",
      items: d.appliedThisWeek,
      detail: (i) => (i.date ? formatDay(i.date, d.timeZone) : ""),
    },
    {
      title: `Pending online assessments (${d.pendingOAs.length})`,
      empty: "No OAs waiting on you.",
      items: d.pendingOAs,
      detail: (i) => (i.date ? `due ${formatWhen(i.date, d.timeZone)}` : "no deadline found"),
    },
    {
      title: `Upcoming interviews (${d.upcomingInterviews.length})`,
      empty: "",
      items: d.upcomingInterviews,
      detail: (i) => (i.date ? formatWhen(i.date, d.timeZone) : ""),
    },
    {
      title: `No response in 21+ days (${d.noResponse.length})`,
      empty: "Everyone has written back within three weeks.",
      items: d.noResponse,
      detail: (i) => {
        const days = daysAgo(i.date);
        return days === null ? "" : `${days} days`;
      },
    },
  ];

  const htmlSections = sections
    .filter((s) => s.items.length > 0 || s.empty)
    .map((s) => {
      const rows = s.items
        .slice(0, MAX_ROWS)
        .map(
          (i) =>
            `<tr><td style="padding:6px 0;border-top:1px solid #f4f4f5"><strong>${escapeHtml(i.company)}</strong><br><span style="color:#71717a;font-size:13px">${escapeHtml(i.role)}</span></td><td style="padding:6px 0;border-top:1px solid #f4f4f5;text-align:right;color:#52525b;font-size:13px;white-space:nowrap">${escapeHtml(s.detail(i))}</td></tr>`,
        )
        .join("");
      const more = s.items.length > MAX_ROWS ? `<p style="margin:4px 0 0;font-size:13px;color:#71717a">and ${s.items.length - MAX_ROWS} more</p>` : "";
      const content = s.items.length ? `<table style="width:100%;border-collapse:collapse">${rows}</table>${more}` : `<p style="margin:0;color:#71717a;font-size:14px">${escapeHtml(s.empty)}</p>`;
      return `<h2 style="font-size:15px;margin:20px 0 8px">${escapeHtml(s.title)}</h2>${content}`;
    })
    .join("");

  const review =
    d.reviewCount > 0
      ? `<p style="margin:20px 0 0;padding:12px;background:#fefce8;border-radius:8px;font-size:14px">${d.reviewCount} email${d.reviewCount === 1 ? "" : "s"} need${d.reviewCount === 1 ? "s" : ""} your review. <a href="${d.appUrl}/review">Review now</a></p>`
      : "";

  const html = layout(
    subject,
    `<h1 style="margin:0;font-size:20px">Your weekly recap</h1>${htmlSections}${review}<p style="margin:24px 0 0">${button(`${d.appUrl}/board`, "Open your board")}</p>`,
    d.appUrl,
    "Sent every Monday morning.",
  );

  const textSections = sections
    .filter((s) => s.items.length > 0 || s.empty)
    .map((s) => {
      const lines = s.items.length
        ? s.items.slice(0, MAX_ROWS).map((i) => `- ${i.company}, ${i.role}${s.detail(i) ? ` (${s.detail(i)})` : ""}`)
        : [s.empty];
      if (s.items.length > MAX_ROWS) lines.push(`  and ${s.items.length - MAX_ROWS} more`);
      return `${s.title}\n${lines.join("\n")}`;
    })
    .join("\n\n");
  const text = `Your weekly recap\n\n${textSections}${d.reviewCount > 0 ? `\n\n${d.reviewCount} email(s) need your review: ${d.appUrl}/review` : ""}\n\nBoard: ${d.appUrl}/board\nNotification settings: ${d.appUrl}/settings`;
  return { subject, html, text };
}
