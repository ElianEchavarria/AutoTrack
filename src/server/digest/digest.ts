import { env } from "@/lib/env";
import { prisma } from "@/server/db";
import { log } from "@/server/logger";
import { sendEmail as defaultSend, type OutgoingEmail } from "@/server/notify/mailer";
import { digestIsEmpty, renderDigest, type DigestData } from "@/server/notify/templates";
import { enqueueDigest } from "@/server/queue/queues";
import { digestWeekDue } from "./schedule";

const DAY_MS = 86_400_000;
/** "No response" means no email from the company for this long. */
export const NO_RESPONSE_DAYS = 21;

/** Every 15 minutes: enqueue a digest for every user whose local Monday morning has arrived. */
export async function sweepDigests(now = new Date(), enqueue = enqueueDigest): Promise<number> {
  const users = await prisma.user.findMany({
    where: { digestEnabled: true, applications: { some: {} } },
    select: { id: true, timezone: true, lastDigestWeek: true },
  });
  let queued = 0;
  for (const u of users) {
    const week = digestWeekDue(now, u.timezone, u.lastDigestWeek);
    if (week && (await enqueue(u.id, week))) queued++;
  }
  return queued;
}

export async function buildDigest(userId: string, now = new Date()): Promise<DigestData | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  if (!user) return null;
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const silentSince = new Date(now.getTime() - NO_RESPONSE_DAYS * DAY_MS);
  const select = { role: true, appliedAt: true, lastEmailAt: true, nextDeadline: true, company: { select: { displayName: true } } } as const;

  const [applied, oas, interviews, stale, reviewCount] = await Promise.all([
    prisma.application.findMany({ where: { userId, appliedAt: { gte: weekAgo } }, select, orderBy: { appliedAt: "desc" } }),
    prisma.application.findMany({ where: { userId, status: "OA" }, select, orderBy: [{ nextDeadline: { sort: "asc", nulls: "last" } }] }),
    prisma.application.findMany({ where: { userId, status: "INTERVIEW", nextDeadline: { gte: now } }, select, orderBy: { nextDeadline: "asc" } }),
    // Still in Applied, and the last thing we heard (or the application itself) is 21+ days old.
    prisma.application.findMany({
      where: {
        userId,
        status: "APPLIED",
        OR: [{ lastEmailAt: { lte: silentSince } }, { lastEmailAt: null, appliedAt: { lte: silentSince } }],
      },
      select,
      orderBy: { lastEmailAt: "asc" },
    }),
    prisma.email.count({ where: { userId, reviewStatus: "PENDING" } }),
  ]);

  const item = (a: (typeof applied)[number], date: Date | null) => ({ company: a.company.displayName, role: a.role, date });
  return {
    timeZone: user.timezone,
    appUrl: env.APP_URL,
    now,
    appliedThisWeek: applied.map((a) => item(a, a.appliedAt)),
    pendingOAs: oas.map((a) => item(a, a.nextDeadline && a.nextDeadline > now ? a.nextDeadline : null)),
    upcomingInterviews: interviews.map((a) => item(a, a.nextDeadline)),
    noResponse: stale.map((a) => item(a, a.lastEmailAt ?? a.appliedAt)),
    reviewCount,
  };
}

export type DigestResult = "sent" | "already_sent" | "empty" | "disabled";

/**
 * Send one weekly digest. The week is claimed in the database first (a compare-and-set
 * on lastDigestWeek), so overlapping sweeps or a retried job send it once; the Resend
 * idempotency key covers a crash between sending and recording.
 */
export async function sendDigest(
  userId: string,
  week: string,
  opts: { now?: Date; send?: (e: OutgoingEmail) => Promise<unknown> } = {},
): Promise<DigestResult> {
  const now = opts.now ?? new Date();
  const send = opts.send ?? defaultSend;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, digestEnabled: true, lastDigestWeek: true } });
  if (!user || !user.digestEnabled) return "disabled";

  const claimed = await prisma.user.updateMany({
    where: { id: userId, OR: [{ lastDigestWeek: null }, { lastDigestWeek: { not: week } }] },
    data: { lastDigestWeek: week },
  });
  if (claimed.count === 0) return "already_sent";

  try {
    const data = await buildDigest(userId, now);
    if (!data || digestIsEmpty(data)) {
      log.info("digest.skipped_empty", { userId, week });
      return "empty";
    }
    await send({ to: user.email, ...renderDigest(data), idempotencyKey: `digest-${userId}-${week}`, tag: "digest" });
    log.info("digest.sent", { userId, week });
    return "sent";
  } catch (err) {
    // Release the claim so the retry can send it.
    await prisma.user.updateMany({ where: { id: userId, lastDigestWeek: week }, data: { lastDigestWeek: user.lastDigestWeek } });
    throw err;
  }
}
