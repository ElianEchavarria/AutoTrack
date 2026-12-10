import type { ApplicationStatus } from "@/generated/prisma/enums";
import { prisma } from "@/server/db";
import { lockUser, recomputeApplication } from "./repository";

export class ApplicationNotFoundError extends Error {
  constructor() {
    super("Application not found");
    this.name = "ApplicationNotFoundError";
  }
}

/**
 * The user dragged a card. Recorded as a MANUAL event (history stays complete) and the
 * override flag is set, so later emails are logged but can't move the card.
 * Scoped by userId in the query itself: a guessed id from another user is "not found".
 */
export async function moveApplication(userId: string, applicationId: string, status: ApplicationStatus, now = new Date()) {
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    const app = await tx.application.findFirst({ where: { id: applicationId, userId }, select: { status: true, manualOverrideAt: true } });
    if (!app) throw new ApplicationNotFoundError();
    if (app.status === status && app.manualOverrideAt) return;

    await tx.event.create({ data: { applicationId, toStatus: status, source: "MANUAL", occurredAt: now } });
    await tx.application.update({ where: { id: applicationId }, data: { manualOverrideAt: now } });
    await recomputeApplication(tx, applicationId, now);
  });
}

/** Hand the card back to automation: status is re-derived from the emails alone. */
export async function resetToAutomatic(userId: string, applicationId: string) {
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    const app = await tx.application.findFirst({
      where: { id: applicationId, userId },
      select: { _count: { select: { events: { where: { source: "AUTO" } } } } },
    });
    if (!app) throw new ApplicationNotFoundError();
    // A card created by hand has no emails to fall back to; keep the manual status.
    if (app._count.events === 0) return;

    await tx.application.update({ where: { id: applicationId }, data: { manualOverrideAt: null } });
    await recomputeApplication(tx, applicationId);
  });
}
