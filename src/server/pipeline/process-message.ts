import { Prisma } from "@/generated/prisma/client";
import {
  findOrCreateApplication,
  lockUser,
  recomputeApplication,
  resolveCompany,
} from "@/server/applications/repository";
import { labelToStatus } from "@/server/applications/status";
import { classifyEmail } from "@/server/classifier/pipeline";
import { decide } from "@/server/classifier/decision";
import { prisma } from "@/server/db";
import { env } from "@/lib/env";
import type { ParsedEmail } from "@/server/gmail/types";
import type { LlmClassifier } from "@/server/llm/classify";

export type ProcessOutcome = "duplicate" | "not_recruiting" | "review" | "applied";

export { decide, type ProcessDecision } from "@/server/classifier/decision";

export interface ProcessOptions {
  timeZone?: string;
  /** The mailbox owner's name, kept out of company extraction and the LLM prompt. */
  selfNames?: readonly string[];
  /** Stage-2 classifier for emails the rules can't settle. Null: rules only. */
  llm?: LlmClassifier | null;
  /** Override for tests; defaults to LLM_DAILY_LIMIT. */
  llmDailyLimit?: number;
}

function startOfUtcDay(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function processMessage(userId: string, email: ParsedEmail, opts: ProcessOptions = {}): Promise<ProcessOutcome> {
  // Skip known messages before spending an LLM call on them. The unique constraint
  // below still decides races; this only avoids paying twice for a redelivery.
  const known = await prisma.email.findUnique({
    where: { userId_gmailMessageId: { userId, gmailMessageId: email.gmailMessageId } },
    select: { id: true },
  });
  if (known) return "duplicate";

  // Classification happens outside the transaction (the LLM call is a network round
  // trip). The body is used here and then dropped with `email`; only results persist.
  const limit = opts.llmDailyLimit ?? env.LLM_DAILY_LIMIT;
  const { result, source, usage } = await classifyEmail(
    {
      from: email.from,
      subject: email.subject,
      text: email.text,
      receivedAt: email.receivedAt,
      hasListUnsubscribe: email.hasListUnsubscribe,
      timeZone: opts.timeZone,
      selfNames: opts.selfNames,
    },
    {
      llm: opts.llm ?? null,
      llmAllowed: async () => (await prisma.llmUsage.count({ where: { userId, createdAt: { gte: startOfUtcDay() } } })) < limit,
    },
  );

  try {
    return await prisma.$transaction(
      async (tx) => {
        await lockUser(tx, userId);

        const existing = await tx.email.findUnique({
          where: { userId_gmailMessageId: { userId, gmailMessageId: email.gmailMessageId } },
          select: { id: true },
        });
        if (existing) return "duplicate";

        // A reply in a thread we already matched belongs to that application, whatever
        // company or role this particular message happens to mention.
        const threadEmail =
          result.label === "NOT_RECRUITING"
            ? null
            : await tx.email.findFirst({
                where: { userId, gmailThreadId: email.gmailThreadId, applicationId: { not: null } },
                select: { applicationId: true },
                orderBy: { receivedAt: "desc" },
              });
        const decision = decide(result, threadEmail !== null);

        const keep = decision.keepMetadata;
        const stored = await tx.email.create({
          data: {
            userId,
            gmailMessageId: email.gmailMessageId,
            gmailThreadId: email.gmailThreadId,
            receivedAt: email.receivedAt,
            fromAddress: keep ? email.from.address : null,
            fromDomain: keep ? email.from.domain : null,
            subject: keep ? email.subject.slice(0, 300) : null,
            classification: result.label,
            confidence: result.confidence,
            classifiedBy: source,
            matchedRule: result.rule,
            extractedCompany: keep ? result.company : null,
            extractedRole: keep ? result.role : null,
            extractedDeadline: keep ? result.deadline : null,
            reviewStatus: decision.review ? "PENDING" : "NONE",
            processedAt: new Date(),
          },
          select: { id: true },
        });
        if (usage) {
          await tx.llmUsage.create({
            data: { userId, emailId: stored.id, model: usage.model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costUsd: usage.costUsd },
          });
        }

        if (!decision.autoApply) return decision.review ? "review" : "not_recruiting";

        const application = threadEmail?.applicationId
          ? { id: threadEmail.applicationId }
          : await findOrCreateApplication(tx, userId, await resolveCompany(tx, userId, result.company!, result.companyDomain), result.role);
        await tx.email.update({ where: { id: stored.id }, data: { applicationId: application.id } });
        await tx.event.create({
          data: {
            applicationId: application.id,
            toStatus: labelToStatus(result.label)!,
            source: "AUTO",
            emailId: stored.id,
            occurredAt: email.receivedAt,
          },
        });
        await recomputeApplication(tx, application.id);
        return "applied";
      },
      { timeout: 20_000, maxWait: 20_000 },
    );
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return "duplicate";
    throw err;
  }
}
