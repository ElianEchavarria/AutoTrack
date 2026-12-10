/**
 * Production routing and cost: how many emails the rules settled vs. the LLM, and the
 * average LLM spend per user. Reads the database only (no email content).
 *
 *   npm run llm:stats
 */
import "../src/worker/load-env";
import { prisma } from "../src/server/db";

async function main() {
  const [bySource, perUser, users] = await Promise.all([
    prisma.email.groupBy({ by: ["classifiedBy"], _count: true }),
    prisma.llmUsage.groupBy({ by: ["userId"], _sum: { costUsd: true, inputTokens: true, outputTokens: true }, _count: true }),
    prisma.user.count(),
  ]);

  const total = bySource.reduce((s, g) => s + g._count, 0);
  const count = (source: string) => bySource.find((g) => g.classifiedBy === source)?._count ?? 0;
  const pct = (n: number) => (total ? `${((n / total) * 100).toFixed(1)}%` : "n/a");
  const totalCost = perUser.reduce((s, u) => s + Number(u._sum.costUsd ?? 0), 0);
  const calls = perUser.reduce((s, u) => s + u._count, 0);

  console.log(`Emails classified: ${total} across ${users} users`);
  console.log(`  rules:  ${count("RULES")} (${pct(count("RULES"))})`);
  console.log(`  LLM:    ${count("LLM")} (${pct(count("LLM"))})`);
  console.log(`  manual: ${count("MANUAL")} (${pct(count("MANUAL"))})`);
  console.log(`LLM calls: ${calls}, total cost $${totalCost.toFixed(4)}`);
  console.log(`Average LLM cost per user: $${(users ? totalCost / users : 0).toFixed(4)} (per user who used it: $${(perUser.length ? totalCost / perUser.length : 0).toFixed(4)})`);
  if (calls) console.log(`Average cost per LLM call: $${(totalCost / calls).toFixed(6)}`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
