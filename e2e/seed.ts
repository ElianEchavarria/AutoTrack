/**
 * Seeds the end-to-end database: one user with a live session, and the synthetic fixture
 * emails loaded through the real classification pipeline (rules only). Writes a
 * Playwright storage state with the session cookie, standing in for Google sign-in,
 * which can't be automated (and shouldn't be: it's Google's page, not ours).
 *
 * Run by e2e/global-setup.ts with DATABASE_URL pointing at autotrack_e2e.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { FIXTURES } from "../src/server/classifier/fixtures";
import { prisma } from "../src/server/db";
import { parseFromHeader } from "../src/server/gmail/mime";
import { processMessage } from "../src/server/pipeline/process-message";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3100";

async function main() {
  if (!new URL(process.env.DATABASE_URL ?? "x://x/none").pathname.endsWith("_e2e")) {
    throw new Error("e2e/seed.ts only runs against an *_e2e database.");
  }
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  const user = await prisma.user.create({ data: { email: "e2e@autotrack.test", name: "Alex Rivera", timezone: "America/New_York" } });
  await prisma.gmailSync.create({ data: { userId: user.id, status: "ACTIVE", historyId: "1", lastSyncedAt: new Date() } });
  for (const f of FIXTURES) {
    await processMessage(
      user.id,
      {
        gmailMessageId: `e2e-${f.id}`,
        gmailThreadId: `e2e-thread-${f.id}`,
        from: parseFromHeader(f.from),
        subject: f.subject,
        receivedAt: new Date(f.receivedAt),
        text: f.body,
        hasListUnsubscribe: f.hasListUnsubscribe ?? false,
      },
      { timeZone: user.timezone, llm: null },
    );
  }

  const sessionToken = randomBytes(24).toString("hex");
  await prisma.session.create({ data: { sessionToken, userId: user.id, expires: new Date(Date.now() + 3600_000) } });
  mkdirSync("e2e/.auth", { recursive: true });
  writeFileSync(
    "e2e/.auth/state.json",
    JSON.stringify({
      cookies: [
        {
          name: "authjs.session-token",
          value: sessionToken,
          domain: new URL(BASE_URL).hostname,
          path: "/",
          expires: Math.floor(Date.now() / 1000) + 3600,
          httpOnly: true,
          secure: false,
          sameSite: "Lax",
        },
      ],
      origins: [],
    }),
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
