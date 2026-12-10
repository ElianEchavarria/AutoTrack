import type { Prisma } from "@/generated/prisma/client";
import { deadlineKey, planReminders, relevantDeadlineKeys } from "./plan";

type Tx = Prisma.TransactionClient;

/**
 * Bring an application's reminders in line with its emails and column. Runs inside the
 * same transaction as every status recompute (new email, review confirm, manual drag),
 * so reminders can't drift from what the board shows.
 *
 * Idempotent: inserts skip existing (application, kind, dueAt, leadHours) rows, so a
 * reminder is never rescheduled or resent; only pending ones are ever cancelled.
 */
export async function syncReminders(tx: Tx, applicationId: string, now = new Date()): Promise<void> {
  const app = await tx.application.findUnique({
    where: { id: applicationId },
    select: {
      userId: true,
      status: true,
      emails: {
        where: { classification: { in: ["OA_INVITE", "INTERVIEW"] }, extractedDeadline: { not: null } },
        select: { id: true, classification: true, extractedDeadline: true },
      },
    },
  });
  if (!app) return;
  const emails = app.emails.map((e) => ({ emailId: e.id, classification: e.classification, extractedDeadline: e.extractedDeadline }));

  const planned = planReminders(emails, app.status, now);
  if (planned.length > 0) {
    await tx.reminder.createMany({
      data: planned.map((r) => ({ userId: app.userId, applicationId, ...r })),
      skipDuplicates: true,
    });
  }

  const keep = relevantDeadlineKeys(emails, app.status, now);
  const pending = await tx.reminder.findMany({
    where: { applicationId, status: "PENDING" },
    select: { id: true, kind: true, dueAt: true },
  });
  const stale = pending.filter((r) => !keep.has(deadlineKey(r.kind, r.dueAt))).map((r) => r.id);
  if (stale.length > 0) {
    await tx.reminder.updateMany({ where: { id: { in: stale }, status: "PENDING" }, data: { status: "CANCELLED" } });
  }
}
