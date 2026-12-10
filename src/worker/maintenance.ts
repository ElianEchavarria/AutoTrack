import { env } from "@/lib/env";
import { sweepDigests } from "@/server/digest/digest";
import { prisma } from "@/server/db";
import { GmailAuthError, gmailClientForUser } from "@/server/gmail";
import { ensureWatch, WATCH_RENEW_BEFORE_MS } from "@/server/gmail/watch";
import { errorFields, log } from "@/server/logger";
import type { MaintenanceJobName } from "@/server/queue/queues";
import { enqueueSync } from "@/server/queue/queues";
import { dispatchDueReminders } from "@/server/reminders/send";

/** Scheduled sweeps. Each one only finds work and enqueues it; the per-user jobs do it. */
export const SCHEDULES: Record<MaintenanceJobName, () => number> = {
  "sync-sweep": () => env.SYNC_POLL_MINUTES * 60_000,
  "watch-renewal": () => 6 * 3600_000,
  "reminder-dispatch": () => 60_000,
  "digest-sweep": () => 15 * 60_000,
};

export async function runMaintenance(name: MaintenanceJobName): Promise<Record<string, unknown>> {
  const now = new Date();
  switch (name) {
    case "sync-sweep": {
      // Bucketed key: one poll job per user per interval, however often the sweep fires.
      const bucket = Math.floor(now.getTime() / SCHEDULES["sync-sweep"]());
      const users = await prisma.gmailSync.findMany({ where: { status: "ACTIVE", historyId: { not: null } }, select: { userId: true } });
      for (const u of users) await enqueueSync(u.userId, `poll${bucket}`);
      return { users: users.length };
    }
    case "watch-renewal": {
      if (!env.GMAIL_PUBSUB_TOPIC) return { skipped: "push not configured" };
      const due = await prisma.gmailSync.findMany({
        where: {
          status: "ACTIVE",
          OR: [{ watchExpiresAt: null }, { watchExpiresAt: { lt: new Date(now.getTime() + WATCH_RENEW_BEFORE_MS) } }],
        },
        select: { userId: true },
      });
      let renewed = 0;
      for (const { userId } of due) {
        try {
          if (await ensureWatch(userId, gmailClientForUser(userId))) renewed++;
        } catch (err) {
          if (err instanceof GmailAuthError) {
            await prisma.gmailSync.update({ where: { userId }, data: { status: "ERROR", lastError: err.message } });
          } else log.warn("watch.renew_failed", { userId, ...errorFields(err) });
        }
      }
      return { due: due.length, renewed };
    }
    case "reminder-dispatch":
      return { queued: await dispatchDueReminders(now) };
    case "digest-sweep":
      return { queued: await sweepDigests(now) };
  }
}
