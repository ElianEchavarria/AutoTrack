import { env } from "@/lib/env";
import { prisma } from "@/server/db";
import { log } from "@/server/logger";
import { sendEmail as defaultSend, type OutgoingEmail } from "@/server/notify/mailer";
import { renderReminder } from "@/server/notify/templates";
import { enqueueReminder } from "@/server/queue/queues";
import { kindStillRelevant } from "./plan";

/** Reminders due now (or overdue from a worker outage), each handed to its own job. */
export async function dispatchDueReminders(now = new Date(), enqueue = enqueueReminder): Promise<number> {
  const due = await prisma.reminder.findMany({
    where: { status: "PENDING", sendAt: { lte: now } },
    select: { id: true },
    orderBy: { sendAt: "asc" },
    take: 500,
  });
  for (const r of due) await enqueue(r.id);
  return due.length;
}

export type ReminderResult = "sent" | "skipped" | "cancelled";

/**
 * Send one reminder. Everything is re-checked at send time, because the world may have
 * moved since it was scheduled: the user turned reminders off, dragged the card to
 * Rejected, or the deadline passed while the worker was down. In those cases the
 * reminder is cancelled rather than sent late.
 */
export async function sendReminder(
  reminderId: string,
  opts: { now?: Date; send?: (e: OutgoingEmail) => Promise<unknown> } = {},
): Promise<ReminderResult> {
  const now = opts.now ?? new Date();
  const send = opts.send ?? defaultSend;
  const r = await prisma.reminder.findUnique({
    where: { id: reminderId },
    select: {
      id: true,
      status: true,
      kind: true,
      dueAt: true,
      user: { select: { email: true, timezone: true, remindersEnabled: true } },
      application: { select: { role: true, status: true, company: { select: { displayName: true } } } },
    },
  });
  if (!r || r.status !== "PENDING") return "skipped";

  const cancelReason = !r.user.remindersEnabled
    ? "disabled"
    : r.dueAt <= now
      ? "deadline_passed"
      : !kindStillRelevant(r.kind, r.application.status)
        ? "status_changed"
        : null;
  if (cancelReason) {
    await prisma.reminder.updateMany({ where: { id: r.id, status: "PENDING" }, data: { status: "CANCELLED" } });
    log.info("reminder.cancelled", { reminderId: r.id, reason: cancelReason });
    return "cancelled";
  }

  const rendered = renderReminder({
    kind: r.kind,
    company: r.application.company.displayName,
    role: r.application.role,
    dueAt: r.dueAt,
    now,
    timeZone: r.user.timezone,
    appUrl: env.APP_URL,
  });
  // The reminder id is the idempotency key: a retry after a timeout can't send twice.
  await send({ to: r.user.email, ...rendered, idempotencyKey: `reminder-${r.id}`, tag: "reminder" });
  await prisma.reminder.update({ where: { id: r.id }, data: { status: "SENT", sentAt: new Date() } });
  return "sent";
}

/** After the last retry: record the failure so it isn't dispatched again forever. */
export async function markReminderFailed(reminderId: string): Promise<void> {
  await prisma.reminder.updateMany({ where: { id: reminderId, status: "PENDING" }, data: { status: "FAILED" } });
}
