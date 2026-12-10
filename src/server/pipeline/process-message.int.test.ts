import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ApplicationNotFoundError, moveApplication, resetToAutomatic } from "@/server/applications/manual";
import { FIXTURES, type LabeledEmail } from "@/server/classifier/fixtures";
import { prisma } from "@/server/db";
import { parseFromHeader } from "@/server/gmail/mime";
import type { ParsedEmail } from "@/server/gmail/types";
import { processMessage } from "./process-message";

const toParsed = (f: LabeledEmail): ParsedEmail => ({
  gmailMessageId: `msg-${f.id}`,
  gmailThreadId: `thread-${f.id}`,
  from: parseFromHeader(f.from),
  subject: f.subject,
  receivedAt: new Date(f.receivedAt),
  text: f.body,
  hasListUnsubscribe: f.hasListUnsubscribe ?? false,
});

const fixture = (id: string) => FIXTURES.find((f) => f.id === id)!;

async function createUser(email: string) {
  return prisma.user.create({ data: { email, timezone: "America/New_York" } });
}

async function board(userId: string) {
  const apps = await prisma.application.findMany({
    where: { userId },
    select: { status: true, role: true, company: { select: { displayName: true } } },
    orderBy: [{ company: { displayName: "asc" } }, { role: "asc" }],
  });
  return apps.map((a) => `${a.company.displayName} | ${a.role} | ${a.status}`);
}

// These tests TRUNCATE tables. Never let them near a real database.
if (!new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname.endsWith("_test")) {
  throw new Error("Integration tests must run against a *_test database (use `npm run test:int`).");
}

beforeEach(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("processMessage (Postgres)", () => {
  it("builds the same board regardless of email arrival order", async () => {
    const inOrder = await createUser("a@test.dev");
    const reversed = await createUser("b@test.dev");

    for (const f of FIXTURES) await processMessage(inOrder.id, toParsed(f));
    for (const f of [...FIXTURES].reverse()) await processMessage(reversed.id, toParsed(f));

    const expected = await board(inOrder.id);
    expect(await board(reversed.id)).toEqual(expected);
    expect(expected).toEqual(
      expect.arrayContaining([
        "Citadel Securities | Software Engineering Intern | REJECTED",
        "Jane Street | Software Engineer Intern | OFFER",
        "Robinhood | Unknown role | REJECTED",
        "Stripe | Software Engineer | REJECTED",
        "Two Sigma | Quantitative Researcher Intern | OA",
      ]),
    );
  });

  it("is idempotent per Gmail message, including concurrent duplicates", async () => {
    const user = await createUser("c@test.dev");
    const email = toParsed(fixture("applied-greenhouse-citadel"));

    const outcomes = await Promise.all([processMessage(user.id, email), processMessage(user.id, email), processMessage(user.id, email)]);
    expect(outcomes.sort()).toEqual(["applied", "duplicate", "duplicate"]);
    expect(await prisma.email.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.event.count()).toBe(1);
  });

  it("stores nothing but the message id for non-recruiting email", async () => {
    const user = await createUser("d@test.dev");
    await processMessage(user.id, toParsed(fixture("not-personal")));
    const row = await prisma.email.findFirstOrThrow({ where: { userId: user.id } });
    expect(row).toMatchObject({ classification: "NOT_RECRUITING", fromAddress: null, subject: null, extractedCompany: null, reviewStatus: "NONE" });
  });

  it("routes low-confidence email to review without touching the board", async () => {
    const user = await createUser("e@test.dev");
    await expect(processMessage(user.id, toParsed(fixture("review-platform-without-status")))).resolves.toBe("review");
    expect(await prisma.application.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.email.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({ reviewStatus: "PENDING" });
  });

  it("keeps a manual override when a newer email arrives, until reset", async () => {
    const user = await createUser("f@test.dev");
    await processMessage(user.id, toParsed(fixture("applied-greenhouse-citadel")));
    const app = await prisma.application.findFirstOrThrow({ where: { userId: user.id } });

    await moveApplication(user.id, app.id, "INTERVIEW");
    await processMessage(user.id, toParsed(fixture("rejection-greenhouse-citadel")));
    expect((await prisma.application.findUniqueOrThrow({ where: { id: app.id } })).status).toBe("INTERVIEW");

    await resetToAutomatic(user.id, app.id);
    expect((await prisma.application.findUniqueOrThrow({ where: { id: app.id } })).status).toBe("REJECTED");
  });

  it("refuses to move another user's application", async () => {
    const owner = await createUser("g@test.dev");
    const attacker = await createUser("h@test.dev");
    await processMessage(owner.id, toParsed(fixture("applied-lever-stripe")));
    const app = await prisma.application.findFirstOrThrow({ where: { userId: owner.id } });

    await expect(moveApplication(attacker.id, app.id, "OFFER")).rejects.toBeInstanceOf(ApplicationNotFoundError);
  });

  it("deleting the user removes every row they own", async () => {
    const user = await createUser("i@test.dev");
    for (const f of FIXTURES) await processMessage(user.id, toParsed(f));
    await prisma.user.delete({ where: { id: user.id } });

    const counts = await Promise.all([prisma.application.count(), prisma.email.count(), prisma.event.count(), prisma.company.count(), prisma.companyAlias.count()]);
    expect(counts).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("matching (Phase 3)", () => {
  const email = (id: string, over: Partial<ParsedEmail>): ParsedEmail => ({
    gmailMessageId: id,
    gmailThreadId: `t-${id}`,
    from: { name: null, address: "jobs@riotgames.com", domain: "riotgames.com" },
    subject: "",
    text: "",
    receivedAt: new Date("2026-10-01T15:00:00Z"),
    hasListUnsubscribe: false,
    ...over,
  });

  it("merges a company seen as a domain label with its real name, keeping the nicer spelling", async () => {
    const user = await createUser("merge@test.dev");
    await processMessage(user.id, email("a", { subject: "Thank you for your application", text: "We have received your application for the Software Engineering Intern role." }));
    await processMessage(user.id, email("b", {
      receivedAt: new Date("2026-10-20T15:00:00Z"),
      subject: "Important information about your application to Riot Games - Software Engineering Intern",
      text: "Unfortunately, we have decided to move forward with other candidates.",
    }));
    expect(await board(user.id)).toEqual(["Riot Games | Software Engineering Intern | REJECTED"]);
    expect(await prisma.company.count({ where: { userId: user.id } })).toBe(1);
  });

  it("attaches a reply to the application its thread is already on", async () => {
    const user = await createUser("thread@test.dev");
    await processMessage(user.id, email("first", {
      gmailThreadId: "shared",
      from: { name: "Acme Careers", address: "careers@acme.com", domain: "acme.com" },
      subject: "Thank you for applying to Acme",
      text: "We received your application for the Data Science Intern position.",
    }));
    // A scheduler replies in the same thread; nothing in it names Acme.
    const outcome = await processMessage(user.id, email("reply", {
      gmailThreadId: "shared",
      receivedAt: new Date("2026-10-08T15:00:00Z"),
      from: { name: "Interview Scheduling", address: "no-reply@calendly.com", domain: "calendly.com" },
      subject: "Re: next steps",
      text: "Please use the link below to schedule your interview.",
    }));
    expect(outcome).toBe("applied");
    expect(await board(user.id)).toEqual(["Acme | Data Science Intern | INTERVIEW"]);
  });

  it("logs LLM usage against the email it was spent on", async () => {
    const user = await createUser("llm@test.dev");
    const llm = {
      model: "test-model",
      classify: async () => ({
        ok: true as const,
        usage: { model: "test-model", inputTokens: 600, outputTokens: 30, costUsd: 0.000075 },
        classification: { label: "INTERVIEW" as const, confidence: 0.92, company: "Acme", role: "Data Intern", deadline: null },
      }),
    };
    const outcome = await processMessage(
      user.id,
      email("vague", { from: { name: "Jo", address: "jo@acme.com", domain: "acme.com" }, subject: "Hello", text: "We would like to move you forward to the next round." }),
      { llm },
    );
    expect(outcome).toBe("applied");
    const stored = await prisma.email.findFirstOrThrow({ where: { userId: user.id }, include: { llmUsage: true } });
    expect(stored.classifiedBy).toBe("LLM");
    expect(stored.llmUsage).toHaveLength(1);
    expect(Number(stored.llmUsage[0]!.costUsd)).toBeCloseTo(0.000075);
  });

  it("stops calling the LLM at the daily limit", async () => {
    const user = await createUser("budget@test.dev");
    let calls = 0;
    const llm = {
      model: "m",
      classify: async () => {
        calls++;
        return { ok: true as const, usage: { model: "m", inputTokens: 1, outputTokens: 1, costUsd: 0 }, classification: { label: "NOT_RECRUITING" as const, confidence: 0.9, company: null, role: null, deadline: null } };
      },
    };
    for (const id of ["1", "2", "3"]) {
      await processMessage(user.id, email(id, { from: { name: "Jo", address: "jo@acme.com", domain: "acme.com" }, subject: "Hi", text: "About your application status." }), { llm, llmDailyLimit: 2 });
    }
    expect(calls).toBe(2);
  });
});
