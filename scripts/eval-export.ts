/**
 * Build a labeling sheet from your own mailbox.
 *
 *   npm run eval:export -- you@gmail.com [--limit 300] [--force]
 *
 * Picks a stratified sample of emails AutoTrack has already seen (every recruiting or
 * review email, topped up with random non-recruiting ones so the classes are not 90%
 * "not recruiting"), re-fetches them read-only from Gmail, and writes:
 *
 *   eval/data/private/emails.jsonl   email text, for the eval only (gitignored)
 *   eval/data/private/labels.csv     open in a spreadsheet and fill in `label`
 *
 * `suggestion` is what AutoTrack currently thinks; type the true label yourself rather
 * than copying it, or the eval measures agreement with itself. This is the one place
 * email bodies are written to disk; delete the folder when you are done.
 */
import "../src/worker/load-env";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { mapWithConcurrency } from "../src/lib/concurrency";
import { prisma } from "../src/server/db";
import { type EvalEmail, LABEL_COLUMNS, toCsv } from "../src/server/eval/dataset";
import { gmailClientForUser, parseGmailMessage } from "../src/server/gmail";

const OUT = "eval/data/private";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: { limit: { type: "string", default: "300" }, force: { type: "boolean", default: false } },
});

function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

async function main() {
  const address = positionals[0];
  if (!address) throw new Error("Usage: npm run eval:export -- <your email> [--limit 300] [--force]");
  const host = new URL(process.env.DATABASE_URL ?? "").hostname;
  if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(host)) {
    throw new Error("eval:export only runs against a local database.");
  }
  if (existsSync(`${OUT}/labels.csv`) && !args.force) {
    throw new Error(`${OUT}/labels.csv already exists. It may hold your labels; pass --force to overwrite it.`);
  }

  const user = await prisma.user.findUnique({ where: { email: address }, select: { id: true } });
  if (!user) throw new Error(`No user ${address}. Sign in and let the first scan finish.`);

  const limit = Number(args.limit);
  const seen = await prisma.email.findMany({
    where: { userId: user.id, gmailMessageId: { not: { startsWith: "demo-" } } },
    select: { gmailMessageId: true, classification: true, reviewStatus: true },
  });
  const interesting = shuffle(seen.filter((e) => e.classification !== "NOT_RECRUITING" || e.reviewStatus !== "NONE"));
  const rest = shuffle(seen.filter((e) => e.classification === "NOT_RECRUITING" && e.reviewStatus === "NONE"));
  const recruitingShare = Math.min(interesting.length, Math.round(limit * 0.6));
  const sample = shuffle([...interesting.slice(0, recruitingShare), ...rest.slice(0, limit - recruitingShare)]);
  console.log(`Fetching ${sample.length} emails from Gmail (${recruitingShare} recruiting or review, ${sample.length - recruitingShare} other)...`);

  const gmail = gmailClientForUser(user.id);
  const fetched = await mapWithConcurrency(sample, 6, async (e) => ({ meta: e, parsed: parseGmailMessage(await gmail.getMessage(e.gmailMessageId)) }));

  const emails: EvalEmail[] = [];
  const rows: string[][] = [[...LABEL_COLUMNS]];
  let n = 0;
  for (const r of fetched) {
    if (r.status !== "fulfilled") continue; // deleted since the scan, etc.
    const { meta, parsed } = r.value;
    const id = `e${String(++n).padStart(3, "0")}`;
    const from = parsed.from.name ? `"${parsed.from.name.replace(/"/g, "'")}" <${parsed.from.address}>` : parsed.from.address;
    emails.push({ id, from, subject: parsed.subject, body: parsed.text, receivedAt: parsed.receivedAt.toISOString(), hasListUnsubscribe: parsed.hasListUnsubscribe });
    rows.push([id, parsed.receivedAt.toISOString().slice(0, 10), from, parsed.subject, meta.classification ?? "", "", "", ""]);
  }

  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/emails.jsonl`, emails.map((e) => JSON.stringify(e)).join("\n") + "\n");
  writeFileSync(`${OUT}/labels.csv`, toCsv(rows));
  console.log(`Wrote ${emails.length} emails to ${OUT}/. Fill in the label column of labels.csv, then run \`npm run eval\`.`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
