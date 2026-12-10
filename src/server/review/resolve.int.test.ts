import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { processMessage } from "@/server/pipeline/process-message";
import { confirmReview, dismissReview, ReviewItemNotFoundError, ReviewValidationError } from "./resolve";

if (!new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname.endsWith("_test")) {
  throw new Error("Integration tests must run against a *_test database (use `npm run test:int`).");
}

beforeEach(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
});
afterAll(async () => {
  await prisma.$disconnect();
});

/** A platform email with no status phrase: the rules send it to review. */
async function pendingEmail(userId: string, id = "m1") {
  const outcome = await processMessage(userId, {
    gmailMessageId: id,
    gmailThreadId: `t-${id}`,
    from: { name: "Acme", address: "no-reply@greenhouse.io", domain: "greenhouse.io" },
    subject: "A message about your candidacy",
    text: "Please log in to the portal to view an update.",
    receivedAt: new Date("2026-10-05T15:00:00Z"),
    hasListUnsubscribe: false,
  });
  expect(outcome).toBe("review");
  return prisma.email.findFirstOrThrow({ where: { userId, gmailMessageId: id } });
}

describe("review queue", () => {
  it("confirming a corrected suggestion puts it on the board and learns the company name", async () => {
    const user = await prisma.user.create({ data: { email: "r@test.dev" } });
    const email = await pendingEmail(user.id);

    await confirmReview(user.id, email.id, { label: "INTERVIEW", company: "  Acme   Robotics ", role: "Hardware Intern" });

    const app = await prisma.application.findFirstOrThrow({ where: { userId: user.id }, include: { company: true } });
    expect(app).toMatchObject({ status: "INTERVIEW", role: "Hardware Intern", company: { displayName: "Acme Robotics" } });
    expect(await prisma.email.findUniqueOrThrow({ where: { id: email.id } })).toMatchObject({ reviewStatus: "RESOLVED", classifiedBy: "MANUAL", applicationId: app.id });
    expect(await prisma.companyAlias.count({ where: { userId: user.id, normalizedName: "acme robotics" } })).toBe(1);

    // Each item can be resolved once.
    await expect(confirmReview(user.id, email.id, { label: "OFFER", company: "Acme", role: null })).rejects.toBeInstanceOf(ReviewItemNotFoundError);
  });

  it("dismissing keeps only the id, like other non-recruiting mail", async () => {
    const user = await prisma.user.create({ data: { email: "d@test.dev" } });
    const email = await pendingEmail(user.id);
    await dismissReview(user.id, email.id);
    expect(await prisma.email.findUniqueOrThrow({ where: { id: email.id } })).toMatchObject({
      reviewStatus: "DISMISSED",
      classification: "NOT_RECRUITING",
      subject: null,
      fromAddress: null,
      extractedCompany: null,
    });
    expect(await prisma.application.count({ where: { userId: user.id } })).toBe(0);
  });

  it("rejects bad input and other users' items", async () => {
    const owner = await prisma.user.create({ data: { email: "o@test.dev" } });
    const other = await prisma.user.create({ data: { email: "x@test.dev" } });
    const email = await pendingEmail(owner.id);
    await expect(confirmReview(owner.id, email.id, { label: "APPLIED", company: "   ", role: null })).rejects.toBeInstanceOf(ReviewValidationError);
    await expect(confirmReview(other.id, email.id, { label: "APPLIED", company: "Acme", role: null })).rejects.toBeInstanceOf(ReviewItemNotFoundError);
    await expect(dismissReview(other.id, email.id)).rejects.toBeInstanceOf(ReviewItemNotFoundError);
  });
});
