/**
 * Score the classifier against a labeled set.
 *
 *   npm run eval                      rules only, on eval/data/private (your labeled emails)
 *   npm run eval -- --llm             rules + LLM fallback (real API calls; costs cents)
 *   npm run eval -- --fixtures        the 25 synthetic regression emails (a smoke test, not a benchmark)
 *
 * Options: --data <dir>  --model <id>  --concurrency <n>  --emails-per-user <n>
 *
 * Writes an aggregate report (no email content) to eval/results/, and the misclassified
 * emails to eval/data/private/errors-<stamp>.jsonl for you to inspect. Needs no database.
 */
import "../src/worker/load-env";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { mapWithConcurrency } from "../src/lib/concurrency";
import { companyMatchKey } from "../src/server/applications/normalize";
import { decide } from "../src/server/classifier/decision";
import { FIXTURES } from "../src/server/classifier/fixtures";
import { classifyEmail } from "../src/server/classifier/pipeline";
import { joinLabels, type LabeledExample, parseJsonl } from "../src/server/eval/dataset";
import { computeMetrics, type EvalRow, formatReport } from "../src/server/eval/metrics";
import { parseFromHeader } from "../src/server/gmail/mime";
import { createAnthropicClassifier } from "../src/server/llm/classify";

const { values: args } = parseArgs({
  options: {
    data: { type: "string", default: "eval/data/private" },
    llm: { type: "boolean", default: false },
    fixtures: { type: "boolean", default: false },
    model: { type: "string" },
    concurrency: { type: "string", default: "4" },
    "emails-per-user": { type: "string", default: "1200" },
  },
});

function loadExamples(): { examples: LabeledExample[]; name: string } {
  if (args.fixtures) {
    return {
      name: "synthetic fixtures (regression smoke test, not an accuracy claim)",
      examples: FIXTURES.map((f) => ({ ...f, label: f.expected.label, company: f.expected.company ?? null, role: f.expected.role ?? null })),
    };
  }
  const dir = args.data!;
  let emailsText: string;
  let labelsText: string;
  try {
    emailsText = readFileSync(join(dir, "emails.jsonl"), "utf8");
    labelsText = readFileSync(join(dir, "labels.csv"), "utf8");
  } catch {
    throw new Error(`No labeled set in ${dir}. Create one with \`npm run eval:export -- you@gmail.com\`, fill in labels.csv, then rerun.`);
  }
  const { examples, unlabeled, problems } = joinLabels(parseJsonl(emailsText), labelsText);
  for (const p of problems) console.warn(`warning: ${p}`);
  if (unlabeled) console.warn(`note: ${unlabeled} rows have no label yet and were skipped.`);
  if (!examples.length) throw new Error("No labeled rows. Fill in the `label` column of labels.csv.");
  return { examples, name: dir };
}

async function main() {
  const { examples, name } = loadExamples();
  const llm = args.llm ? createAnthropicClassifier({ model: args.model }) : null;
  console.log(`Evaluating ${examples.length} emails, ${llm ? `rules + LLM (${llm.model})` : "rules only"}...`);

  const results = await mapWithConcurrency(examples, Number(args.concurrency), async (ex) => {
    const out = await classifyEmail(
      {
        from: parseFromHeader(ex.from),
        subject: ex.subject,
        text: ex.body,
        receivedAt: new Date(ex.receivedAt),
        hasListUnsubscribe: ex.hasListUnsubscribe ?? false,
        timeZone: "America/New_York",
      },
      { llm },
    );
    const decision = decide(out.result);
    const row: EvalRow = {
      id: ex.id,
      expected: ex.label,
      predicted: out.result.label,
      source: out.source,
      autoApplied: decision.autoApply,
      review: decision.review,
      costUsd: out.usage?.costUsd ?? 0,
      llmCalled: out.usage !== null,
      ...(ex.company ? { companyCorrect: companyMatchKey(out.result.company ?? "") === companyMatchKey(ex.company) } : {}),
    };
    return { ex, out, row };
  });

  const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const failed = results.length - ok.length;
  if (failed) console.warn(`warning: ${failed} emails failed to classify and were left out.`);

  const unavailable = ok.filter((r) => r.out.llmSkipped === "unavailable").length;
  if (llm && unavailable) console.warn(`warning: the LLM was unavailable for ${unavailable} emails (no credentials?). Those use the rules result.`);

  const metrics = computeMetrics(ok.map((r) => r.row));
  const mode = llm ? "rules + LLM fallback" : "rules only";
  const report = formatReport(metrics, { dataset: name, mode, model: llm?.model ?? null, emailsPerUser: Number(args["emails-per-user"]) });
  console.log(`\n${report}`);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const tag = `${args.fixtures ? "fixtures" : "labeled"}-${llm ? "llm" : "rules"}`;
  mkdirSync("eval/results", { recursive: true });
  writeFileSync(`eval/results/${stamp}-${tag}.md`, report);

  // Misclassifications include subjects, so they stay in the gitignored private folder.
  const errors = ok
    .filter((r) => r.row.expected !== r.row.predicted)
    .map((r) => ({ id: r.ex.id, subject: r.ex.subject, from: r.ex.from, expected: r.row.expected, predicted: r.row.predicted, confidence: r.out.result.confidence, rule: r.out.result.rule }));
  mkdirSync("eval/data/private", { recursive: true });
  const errorsPath = `eval/data/private/errors-${stamp}-${tag}.jsonl`;
  writeFileSync(errorsPath, errors.map((e) => JSON.stringify(e)).join("\n") + (errors.length ? "\n" : ""));
  console.log(`Report: eval/results/${stamp}-${tag}.md\nMisclassified (${errors.length}): ${errorsPath}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
