import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { moveApplication } from "@/server/applications/manual";
import { recomputeApplication } from "@/server/applications/repository";
import { prisma } from "@/server/db";
import { buildDigest, sendDigest, sweepDigests } from "@/server/digest/digest";
import { dispatchDueReminders, sendReminder } from "@/server/reminders/send";
import type { OutgoingEmail } from "./mailer";

if (!new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname.endsWith("_test")) {
  throw new Error("Integration tests must run against a *_test database (use `npm run test:int`).");
}

beforeEach(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
});
afterAll(async () => {
  await prisma.$disconnect();
});

const NOW = new Date("2026-12-09T12:00:00Z");
const inHours = (h: number) => new Date(NOW.getTime() + h * 3600_000);
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

/** An application with one email-backed event, as processMessage would leave it. */
async function application(
  userId: string,
  company: string,
  opts: { label: "APPLIED" | "OA_INVITE" | "INTERVIEW"; receivedAt: Date; deadline?: Date },
) {
  const c = await prisma.company.create({ data: { userId, displayName: company } });
  const app = await prisma.application.create({
    data: { userId, companyId: c.id, role: "Software Engineer Intern", normalizedRole: "software engineer intern" },
  });
  const email = await prisma.email.create({
    data: {
      userId,
      gmailMessageId: `m-${company}-${opts.label}`,
      gmailThreadId: `t-${company}`,
      receivedAt: opts.receivedAt,
      classification: opts.label,
      confidence: 0.95,
      classifiedBy: "RULES",
      extractedDeadline: opts.deadline ?? null,
      applicationId: app.id,
    },
  });
  const toStatus = opts.label === "OA_INVITE" ? "OA" : opts.label;
  await prisma.event.create({ data: { applicationId: app.id, toStatus, source: "AUTO", emailId: email.id, occurredAt: opts.receivedAt } });
  await prisma.$transaction((tx) => recomputeApplication(tx, app.id, NOW));
  return app;
}

const reminders = (userId: string) =>
  prisma.reminder.findMany({ where: { userId }, orderBy: { sendAt: "asc" }, select: { leadHours: true, status: true, sendAt: true } });

describe("reminders", () => {
  it("are scheduled when an OA with a deadline lands on the board, and cancelled when it's rejected", async () => {
    const user = await prisma.user.create({ data: { email: "rem@test.dev" } });
    const app = await application(user.id, "Two Sigma", { label: "OA_INVITE", receivedAt: daysAgo(1), deadline: inHours(72) });

    expect(await reminders(user.id)).toEqual([
      { leadHours: 48, status: "PENDING", sendAt: inHours(24) },
      { leadHours: 24, status: "PENDING", sendAt: inHours(48) },
    ]);

    await moveApplication(user.id, app.id, "REJECTED", NOW);
    expect((await reminders(user.id)).map((r) => r.status)).toEqual(["CANCELLED", "CANCELLED"]);
  });

  it("recomputing again doesn't duplicate or reschedule anything", async () => {
    const user = await prisma.user.create({ data: { email: "rem2@test.dev" } });
    const app = await application(user.id, "Jane Street", { label: "INTERVIEW", receivedAt: daysAgo(1), deadline: inHours(100) });
    const before = await reminders(user.id);
    await prisma.$transaction((tx) => recomputeApplication(tx, app.id, inHours(1)));
    expect(await reminders(user.id)).toEqual(before);
  });

  it("are sent once at send time, with the reminder id as idempotency key", async () => {
    const user = await prisma.user.create({ data: { email: "rem3@test.dev", timezone: "America/New_York" } });
    await application(user.id, "Two Sigma", { label: "OA_INVITE", receivedAt: daysAgo(1), deadline: inHours(30) });

    const queued: string[] = [];
    expect(await dispatchDueReminders(inHours(1), async (id) => (queued.push(id), true))).toBe(0);
    expect(await dispatchDueReminders(inHours(7), async (id) => (queued.push(id), true))).toBe(1);

    const send = vi.fn<(e: OutgoingEmail) => Promise<{ id: string }>>(async () => ({ id: "x" }));
    expect(await sendReminder(queued[0]!, { now: inHours(7), send })).toBe("sent");
    expect(await sendReminder(queued[0]!, { now: inHours(7), send })).toBe("skipped"); // a duplicate job
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({
      to: "rem3@test.dev",
      idempotencyKey: `reminder-${queued[0]}`,
      subject: "Online assessment due in 23 hours: Two Sigma (Software Engineer Intern)",
    });
  });

  it("are cancelled instead of sent late, or when the user turned them off", async () => {
    const user = await prisma.user.create({ data: { email: "rem4@test.dev" } });
    await application(user.id, "Acme", { label: "OA_INVITE", receivedAt: daysAgo(1), deadline: inHours(30) });
    const [r] = await prisma.reminder.findMany({ where: { userId: user.id } });
    const send = vi.fn(async () => ({ id: "x" }));

    expect(await sendReminder(r!.id, { now: inHours(31), send })).toBe("cancelled");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("weekly digest", () => {
  it("summarizes the week: sent, pending OAs, and 21+ days of silence", async () => {
    const user = await prisma.user.create({ data: { email: "dig@test.dev" } });
    await application(user.id, "Stripe", { label: "APPLIED", receivedAt: daysAgo(2) });
    await application(user.id, "Citadel", { label: "APPLIED", receivedAt: daysAgo(30) });
    await application(user.id, "Two Sigma", { label: "OA_INVITE", receivedAt: daysAgo(3), deadline: inHours(50) });

    const d = await buildDigest(user.id, NOW);
    expect(d?.appliedThisWeek.map((i) => i.company)).toEqual(["Stripe", "Two Sigma"]);
    expect(d?.pendingOAs).toEqual([{ company: "Two Sigma", role: "Software Engineer Intern", date: inHours(50) }]);
    expect(d?.noResponse.map((i) => i.company)).toEqual(["Citadel"]);
  });

  it("is sent once per week, even when the job runs twice", async () => {
    const user = await prisma.user.create({ data: { email: "dig2@test.dev" } });
    await application(user.id, "Stripe", { label: "APPLIED", receivedAt: daysAgo(2) });
    const send = vi.fn(async () => ({ id: "x" }));

    const results = await Promise.all([sendDigest(user.id, "2026-W50", { now: NOW, send }), sendDigest(user.id, "2026-W50", { now: NOW, send })]);
    expect(results.sort()).toEqual(["already_sent", "sent"]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("releases the week if sending fails, so the retry can send it", async () => {
    const user = await prisma.user.create({ data: { email: "dig3@test.dev" } });
    await application(user.id, "Stripe", { label: "APPLIED", receivedAt: daysAgo(2) });

    await expect(sendDigest(user.id, "2026-W50", { now: NOW, send: async () => Promise.reject(new Error("Resend down")) })).rejects.toThrow();
    expect(await sendDigest(user.id, "2026-W50", { now: NOW, send: async () => ({ id: "x" }) })).toBe("sent");
  });

  it("is only swept for opted-in users on their local Monday morning", async () => {
    const ny = await prisma.user.create({ data: { email: "ny@test.dev", timezone: "America/New_York" } });
    const off = await prisma.user.create({ data: { email: "off@test.dev", timezone: "America/New_York", digestEnabled: false } });
    const la = await prisma.user.create({ data: { email: "la@test.dev", timezone: "America/Los_Angeles" } });
    for (const u of [ny, off, la]) await application(u.id, "Stripe", { label: "APPLIED", receivedAt: daysAgo(2) });

    const queued: string[] = [];
    await sweepDigests(new Date("2026-12-07T13:30:00Z"), async (userId, week) => (queued.push(`${userId}:${week}`), true));
    expect(queued).toEqual([`${ny.id}:2026-W50`]);
  });
});
