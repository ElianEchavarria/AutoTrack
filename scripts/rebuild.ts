/**
 * Re-run the classifier over a user's mailbox after it improves.
 *
 *   npm run rebuild -- you@gmail.com [--force]
 *
 * Email bodies are never stored, so re-classifying means re-reading Gmail. This deletes
 * the user's derived data (applications, companies, email metadata, LLM usage log) and
 * queues a fresh 90-day scan; the account and Gmail connection stay. Manual card moves
 * would be lost, so it refuses while any exist unless --force. Local databases only.
 */
import "../src/worker/load-env";
import { parseArgs } from "node:util";
import { prisma } from "../src/server/db";
import { closeQueues, enqueueBackfill } from "../src/server/queue/queues";

const { values: args, positionals } = parseArgs({ allowPositionals: true, options: { force: { type: "boolean", default: false } } });

async function main() {
  const address = positionals[0];
  if (!address) throw new Error("Usage: npm run rebuild -- <your email> [--force]");
  const host = new URL(process.env.DATABASE_URL ?? "").hostname;
  if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(host)) {
    throw new Error("rebuild only runs against a local database.");
  }
  const user = await prisma.user.findUnique({ where: { email: address }, select: { id: true } });
  if (!user) throw new Error(`No user ${address}.`);

  const manual = await prisma.application.count({ where: { userId: user.id, OR: [{ manualOverrideAt: { not: null } }, { origin: "MANUAL" }] } });
  if (manual && !args.force) {
    throw new Error(`${manual} application(s) have manual changes that a rebuild would lose. Pass --force to rebuild anyway.`);
  }

  const deleted = await prisma.$transaction(async (tx) => {
    const applications = await tx.application.deleteMany({ where: { userId: user.id } }); // events and reminders cascade
    const emails = await tx.email.deleteMany({ where: { userId: user.id } });
    await tx.llmUsage.deleteMany({ where: { userId: user.id } });
    await tx.company.deleteMany({ where: { userId: user.id } }); // aliases cascade
    await tx.gmailSync.updateMany({ where: { userId: user.id }, data: { status: "NOT_STARTED", backfillProcessed: 0, backfillTotal: null, lastError: null } });
    return { applications: applications.count, emails: emails.count };
  });
  await enqueueBackfill(user.id);
  console.log(`Cleared ${deleted.applications} applications and ${deleted.emails} emails. A fresh scan is queued; keep the worker running.`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeQueues();
    await prisma.$disconnect();
  });
