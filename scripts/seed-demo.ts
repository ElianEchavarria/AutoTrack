/**
 * Load the synthetic fixture emails into a signed-in user's account, through the real
 * classification pipeline, so the board can be explored without real recruiting mail.
 *
 *   npm run demo:seed -- you@gmail.com
 *
 * Demo emails get ids prefixed "demo-"; "Delete my data" removes them like anything else.
 */
import "../src/worker/load-env";
import { FIXTURES } from "../src/server/classifier/fixtures";
import { prisma } from "../src/server/db";
import { parseFromHeader } from "../src/server/gmail/mime";
import { processMessage, type ProcessOutcome } from "../src/server/pipeline/process-message";

async function main() {
  const email = process.argv[2];
  if (!email) throw new Error("Usage: npm run demo:seed -- <email of a user who has signed in>");

  const host = new URL(process.env.DATABASE_URL ?? "").hostname;
  if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(host)) {
    throw new Error("demo:seed only runs against a local database.");
  }

  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, timezone: true } });
  if (!user) throw new Error(`No user ${email}. Sign in to the app once first.`);

  const counts: Record<ProcessOutcome, number> = { applied: 0, review: 0, not_recruiting: 0, duplicate: 0 };
  for (const f of FIXTURES) {
    const outcome = await processMessage(
      user.id,
      {
        gmailMessageId: `demo-${f.id}`,
        gmailThreadId: `demo-${f.id}`,
        from: parseFromHeader(f.from),
        subject: f.subject,
        receivedAt: new Date(f.receivedAt),
        text: f.body,
        hasListUnsubscribe: f.hasListUnsubscribe ?? false,
      },
      { timeZone: user.timezone },
    );
    counts[outcome]++;
  }
  console.log(`Seeded ${FIXTURES.length} demo emails:`, counts);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
