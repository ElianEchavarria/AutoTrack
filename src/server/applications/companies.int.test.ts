import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { processMessage } from "@/server/pipeline/process-message";
import { CompanyValidationError, mergeCompanies, renameCompany } from "./companies";
import { moveApplication } from "./manual";
import { normalizeCompanyName } from "./normalize";

if (!new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname.endsWith("_test")) {
  throw new Error("Integration tests must run against a *_test database (use `npm run test:int`).");
}

beforeEach(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
});
afterAll(async () => {
  await prisma.$disconnect();
});

let n = 0;
async function email(userId: string, from: string, subject: string, body: string, receivedAt: string) {
  n++;
  return processMessage(userId, {
    gmailMessageId: `m${n}`,
    gmailThreadId: `t${n}`,
    from: { name: null, address: from, domain: from.split("@")[1]! },
    subject,
    text: body,
    receivedAt: new Date(receivedAt),
    hasListUnsubscribe: false,
  });
}

const board = (userId: string) =>
  prisma.application.findMany({
    where: { userId },
    select: { role: true, status: true, company: { select: { displayName: true } }, _count: { select: { emails: true } } },
    orderBy: { role: "asc" },
  });

describe("company merge and rename", () => {
  it("merges duplicates, combining same-role applications and re-deriving their status", async () => {
    const user = await prisma.user.create({ data: { email: "m@test.dev" } });
    await email(user.id, "no-reply@greenhouse.io", "Thank you for applying to Citadel LLC", "Thank you for applying for the Software Engineering Intern position at Citadel LLC. We have received your application.", "2026-10-01T15:00:00Z");
    await email(user.id, "recruiting@citadelsecurities.com", "Citadel Securities: next steps", "We'd like to invite you to an interview for the Software Engineering Intern position at Citadel Securities. Please share your availability.", "2026-10-10T15:00:00Z");
    await email(user.id, "no-reply@greenhouse.io", "Thank you for applying to Citadel Securities", "Thank you for applying for the Quant Research Intern position at Citadel Securities. We have received your application.", "2026-10-02T15:00:00Z");

    const companies = await prisma.company.findMany({ where: { userId: user.id }, orderBy: { displayName: "asc" } });
    expect(companies.map((c) => c.displayName)).toEqual(["Citadel", "Citadel Securities"]);
    const [citadel, securities] = companies as [(typeof companies)[0], (typeof companies)[0]];

    expect(await mergeCompanies(user.id, citadel.id, securities.id)).toEqual({ mergedApplications: 1 });
    expect(await board(user.id)).toEqual([
      { role: "Quant Research Intern", status: "APPLIED", company: { displayName: "Citadel Securities" }, _count: { emails: 1 } },
      // Applied (from "Citadel") + interview (from "Citadel Securities") = one card at Interview.
      { role: "Software Engineering Intern", status: "INTERVIEW", company: { displayName: "Citadel Securities" }, _count: { emails: 2 } },
    ]);

    // The old name now resolves to the winner.
    await email(user.id, "no-reply@greenhouse.io", "Update from Citadel LLC", "Unfortunately we will not be moving forward with your application for the Software Engineering Intern position at Citadel LLC.", "2026-10-20T15:00:00Z");
    expect(await prisma.company.count({ where: { userId: user.id } })).toBe(1);
    expect((await board(user.id)).find((a) => a.role === "Software Engineering Intern")?.status).toBe("REJECTED");
  });

  it("keeps a manual placement through a merge", async () => {
    const user = await prisma.user.create({ data: { email: "m2@test.dev" } });
    await email(user.id, "no-reply@greenhouse.io", "Thank you for applying to Acme", "Thank you for applying for the Software Engineering Intern position at Acme. We have received your application.", "2026-10-01T15:00:00Z");
    await email(user.id, "no-reply@greenhouse.io", "Thank you for applying to Acme Robotics", "Thank you for applying for the Software Engineering Intern position at Acme Robotics. We have received your application.", "2026-10-02T15:00:00Z");
    const [a, b] = await prisma.company.findMany({ where: { userId: user.id }, orderBy: { displayName: "asc" } });
    const app = await prisma.application.findFirstOrThrow({ where: { companyId: a!.id } });
    await moveApplication(user.id, app.id, "OFFER");

    await mergeCompanies(user.id, a!.id, b!.id);
    expect((await board(user.id)).map((x) => x.status)).toEqual(["OFFER"]);
  });

  it("refuses to merge another user's company or a company into itself", async () => {
    const me = await prisma.user.create({ data: { email: "me@test.dev" } });
    const other = await prisma.user.create({ data: { email: "other@test.dev" } });
    const mine = await prisma.company.create({ data: { userId: me.id, displayName: "Mine" } });
    const theirs = await prisma.company.create({ data: { userId: other.id, displayName: "Theirs" } });
    await expect(mergeCompanies(me.id, mine.id, theirs.id)).rejects.toThrow("Company not found");
    await expect(mergeCompanies(me.id, mine.id, mine.id)).rejects.toThrow(CompanyValidationError);
  });

  it("renames, learning the new name, but won't steal another company's name", async () => {
    const user = await prisma.user.create({ data: { email: "r@test.dev" } });
    const a = await prisma.company.create({ data: { userId: user.id, displayName: "Tmobile", aliases: { create: { userId: user.id, normalizedName: normalizeCompanyName("Tmobile") } } } });
    await prisma.company.create({ data: { userId: user.id, displayName: "AT&T", aliases: { create: { userId: user.id, normalizedName: normalizeCompanyName("AT&T") } } } });

    await renameCompany(user.id, a.id, "  T-Mobile ");
    expect((await prisma.company.findUniqueOrThrow({ where: { id: a.id } })).displayName).toBe("T-Mobile");
    await expect(renameCompany(user.id, a.id, "AT&T")).rejects.toThrow("Merge the two instead");
  });
});
