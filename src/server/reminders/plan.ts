import type { ApplicationStatus, EmailClassification, ReminderKind } from "@/generated/prisma/enums";

/** Reminders go out this many hours before an OA deadline or interview. */
export const LEAD_HOURS = [48, 24] as const;
/** Don't remind about something less than this far away: it's too late to be useful. */
const MIN_NOTICE_MS = 60 * 60 * 1000;
const HOUR_MS = 3600 * 1000;

export interface DeadlineEmail {
  emailId: string;
  classification: EmailClassification | null;
  extractedDeadline: Date | null;
}

export interface PlannedReminder {
  kind: ReminderKind;
  dueAt: Date;
  leadHours: number;
  sendAt: Date;
  emailId: string;
}

/** Which deadline kind an email implies, if any. */
export function reminderKind(classification: EmailClassification | null): ReminderKind | null {
  if (classification === "OA_INVITE") return "OA_DEADLINE";
  if (classification === "INTERVIEW") return "INTERVIEW";
  return null;
}

/**
 * Whether a reminder of this kind still makes sense for an application in this column.
 * Rejected or offered: nothing to prepare for. Past the OA stage: the OA is done.
 * The column already reflects manual overrides, so dragging a card to Rejected also
 * cancels its reminders.
 */
export function kindStillRelevant(kind: ReminderKind, status: ApplicationStatus): boolean {
  if (status === "OFFER" || status === "REJECTED") return false;
  if (kind === "OA_DEADLINE") return status === "APPLIED" || status === "OA";
  return true;
}

/**
 * The reminders an application should have right now: one per (deadline, lead time).
 * A deadline that arrives with less than 48h of notice still gets the 24h reminder; one
 * that arrives with less than 24h gets a single reminder, sent right away.
 *
 * Pure: the caller inserts the result with skip-duplicates, so re-planning never resends
 * or reschedules a reminder that already exists.
 */
export function planReminders(emails: readonly DeadlineEmail[], status: ApplicationStatus, now: Date): PlannedReminder[] {
  const planned = new Map<string, PlannedReminder>();
  for (const email of emails) {
    const kind = reminderKind(email.classification);
    const dueAt = email.extractedDeadline;
    if (!kind || !dueAt || !kindStillRelevant(kind, status)) continue;
    if (dueAt.getTime() - now.getTime() < MIN_NOTICE_MS) continue;

    const leads = LEAD_HOURS.map((leadHours) => ({ leadHours, sendAt: new Date(dueAt.getTime() - leadHours * HOUR_MS) })).filter(
      (l) => l.sendAt > now,
    );
    if (leads.length === 0) leads.push({ leadHours: 24, sendAt: now });

    for (const { leadHours, sendAt } of leads) {
      // Two emails about the same deadline (invite + reminder from the platform) plan one reminder.
      const key = reminderKey(kind, dueAt, leadHours);
      if (!planned.has(key)) planned.set(key, { kind, dueAt, leadHours, sendAt, emailId: email.emailId });
    }
  }
  return [...planned.values()].sort((a, b) => a.sendAt.getTime() - b.sendAt.getTime());
}

/**
 * Deadlines that still deserve reminders, as `kind|dueAt` keys. A pending reminder whose
 * deadline isn't in this set gets cancelled. Deliberately not "the planned set": a 48h
 * reminder whose send time passed a moment ago but hasn't been dispatched yet is no
 * longer *planned*, and must still go out.
 */
export function relevantDeadlineKeys(emails: readonly DeadlineEmail[], status: ApplicationStatus, now: Date): Set<string> {
  const keys = new Set<string>();
  for (const email of emails) {
    const kind = reminderKind(email.classification);
    if (kind && email.extractedDeadline && email.extractedDeadline > now && kindStillRelevant(kind, status)) {
      keys.add(deadlineKey(kind, email.extractedDeadline));
    }
  }
  return keys;
}

export function deadlineKey(kind: ReminderKind, dueAt: Date): string {
  return `${kind}|${dueAt.toISOString()}`;
}

export function reminderKey(kind: ReminderKind, dueAt: Date, leadHours: number): string {
  return `${kind}|${dueAt.toISOString()}|${leadHours}`;
}
