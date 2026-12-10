import type { EmailClassification } from "@/generated/prisma/enums";
import { findOrCreateApplication, lockUser, recomputeApplication, resolveCompany } from "@/server/applications/repository";
import { labelToStatus } from "@/server/applications/status";
import { registrableDomain, senderKind } from "@/server/classifier/senders";
import { prisma } from "@/server/db";

export class ReviewItemNotFoundError extends Error {
  constructor() {
    super("Review item not found");
    this.name = "ReviewItemNotFoundError";
  }
}

export class ReviewValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewValidationError";
  }
}

export type RecruitingLabel = Exclude<EmailClassification, "NOT_RECRUITING">;

export interface ReviewDecision {
  label: RecruitingLabel;
  company: string;
  role: string | null;
}

/**
 * The user confirms or corrects a pending email. It then flows into the board exactly
 * like an automatic match: an email-backed event, folded by date. The user's company
 * spelling becomes an alias, so later emails with that name match on their own.
 */
export async function confirmReview(userId: string, emailId: string, decision: ReviewDecision): Promise<{ applicationId: string }> {
  const company = decision.company.trim().replace(/\s+/g, " ");
  const role = decision.role?.trim().replace(/\s+/g, " ") || null;
  if (company.length < 1 || company.length > 80) throw new ReviewValidationError("Enter a company name (up to 80 characters).");
  if (role && role.length > 120) throw new ReviewValidationError("Role is too long (up to 120 characters).");
  const status = labelToStatus(decision.label);
  if (!status) throw new ReviewValidationError("Pick a stage.");

  return prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    const email = await tx.email.findFirst({
      where: { id: emailId, userId, reviewStatus: "PENDING" },
      select: { id: true, fromDomain: true, receivedAt: true, extractedDeadline: true },
    });
    if (!email) throw new ReviewItemNotFoundError();

    const domain = email.fromDomain && senderKind(email.fromDomain) === "other" ? registrableDomain(email.fromDomain) : null;
    const companyId = await resolveCompany(tx, userId, company, domain);
    const application = await findOrCreateApplication(tx, userId, companyId, role);
    const keepsDeadline = decision.label === "OA_INVITE" || decision.label === "INTERVIEW";

    await tx.email.update({
      where: { id: email.id },
      data: {
        classification: decision.label,
        confidence: 1,
        classifiedBy: "MANUAL",
        extractedCompany: company,
        extractedRole: role,
        extractedDeadline: keepsDeadline ? email.extractedDeadline : null,
        reviewStatus: "RESOLVED",
        applicationId: application.id,
      },
    });
    await tx.event.upsert({
      where: { applicationId_emailId: { applicationId: application.id, emailId: email.id } },
      create: { applicationId: application.id, emailId: email.id, toStatus: status, source: "AUTO", occurredAt: email.receivedAt },
      update: { toStatus: status },
    });
    await recomputeApplication(tx, application.id);
    return { applicationId: application.id };
  });
}

/** "Not recruiting": drop it from the queue and keep only the id, like any other non-recruiting email. */
export async function dismissReview(userId: string, emailId: string): Promise<void> {
  const { count } = await prisma.email.updateMany({
    where: { id: emailId, userId, reviewStatus: "PENDING" },
    data: {
      reviewStatus: "DISMISSED",
      classification: "NOT_RECRUITING",
      classifiedBy: "MANUAL",
      confidence: 1,
      fromAddress: null,
      fromDomain: null,
      subject: null,
      extractedCompany: null,
      extractedRole: null,
      extractedDeadline: null,
    },
  });
  if (count === 0) throw new ReviewItemNotFoundError();
}
