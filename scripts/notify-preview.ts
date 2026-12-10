/**
 * Preview AutoTrack's emails with your real board, without waiting for Monday or a deadline.
 *
 *   npm run notify:preview -- you@gmail.com
 *
 * Renders this week's digest and a sample reminder (for your nearest upcoming deadline,
 * or a made-up one) and sends both through the normal mailer: to .outbox/ locally, or
 * through Resend if RESEND_API_KEY is set. Changes nothing in the database.
 */
import "../src/worker/load-env";
import { prisma } from "../src/server/db";
import { buildDigest } from "../src/server/digest/digest";
import { sendEmail } from "../src/server/notify/mailer";
import { renderDigest, renderReminder } from "../src/server/notify/templates";
import { env } from "../src/lib/env";

async function main() {
  const address = process.argv[2];
  if (!address) throw new Error("Usage: npm run notify:preview -- <your email>");
  const user = await prisma.user.findUnique({ where: { email: address }, select: { id: true, email: true, timezone: true } });
  if (!user) throw new Error(`No user ${address}.`);
  const now = new Date();
  const stamp = now.getTime();

  const digest = await buildDigest(user.id, now);
  if (digest) {
    await sendEmail({ to: user.email, ...renderDigest(digest), idempotencyKey: `preview-digest-${stamp}`, tag: "test" });
  }

  const next = await prisma.application.findFirst({
    where: { userId: user.id, nextDeadline: { gt: now }, status: { in: ["OA", "INTERVIEW"] } },
    orderBy: { nextDeadline: "asc" },
    select: { role: true, status: true, nextDeadline: true, company: { select: { displayName: true } } },
  });
  const reminder = renderReminder({
    kind: next?.status === "INTERVIEW" ? "INTERVIEW" : "OA_DEADLINE",
    company: next?.company.displayName ?? "Example Corp",
    role: next?.role ?? "Software Engineer Intern",
    dueAt: next?.nextDeadline ?? new Date(now.getTime() + 24 * 3600_000),
    now,
    timeZone: user.timezone,
    appUrl: env.APP_URL,
  });
  await sendEmail({ to: user.email, ...reminder, idempotencyKey: `preview-reminder-${stamp}`, tag: "test" });

  console.log(
    env.RESEND_API_KEY
      ? `Sent a digest and a reminder preview to ${user.email} via Resend.`
      : "Wrote a digest and a reminder preview to .outbox/ (open the .html files in a browser).",
  );
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
