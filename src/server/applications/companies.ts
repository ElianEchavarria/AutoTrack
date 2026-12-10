import { prisma } from "@/server/db";
import { normalizeCompanyName } from "./normalize";
import { lockUser, recomputeApplication, type Tx } from "./repository";

export class CompanyNotFoundError extends Error {
  constructor() {
    super("Company not found");
    this.name = "CompanyNotFoundError";
  }
}

export class CompanyValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CompanyValidationError";
  }
}

const MAX_NAME = 80;

/**
 * Merge `fromId` into `intoId`: "Citadel LLC" and "Citadel" are the same employer.
 *
 * Name normalization can't safely decide this on its own ("Citadel" vs "Citadel
 * Securities" are different legal entities), so it's the user's call. Because every
 * name lives in CompanyAlias, a merge is a re-pointing, not a rewrite: the loser's
 * aliases move to the winner, so future emails under either name land on the winner.
 *
 * Applications with the same role are merged too (their emails, events and reminders
 * move over and the status is re-derived from the combined log); different roles simply
 * move to the winning company.
 */
export async function mergeCompanies(userId: string, fromId: string, intoId: string): Promise<{ mergedApplications: number }> {
  if (fromId === intoId) throw new CompanyValidationError("Pick a different company to merge into.");
  return prisma.$transaction(
    async (tx) => {
      await lockUser(tx, userId);
      const [from, into] = await Promise.all([
        tx.company.findFirst({ where: { id: fromId, userId }, select: { id: true, domain: true } }),
        tx.company.findFirst({ where: { id: intoId, userId }, select: { id: true, domain: true } }),
      ]);
      if (!from || !into) throw new CompanyNotFoundError();

      await tx.companyAlias.updateMany({ where: { companyId: from.id }, data: { companyId: into.id } });
      if (!into.domain && from.domain) await tx.company.update({ where: { id: into.id }, data: { domain: from.domain } });

      const [moving, staying] = await Promise.all([
        tx.application.findMany({ where: { companyId: from.id }, select: { id: true, normalizedRole: true } }),
        tx.application.findMany({ where: { companyId: into.id }, select: { id: true, normalizedRole: true } }),
      ]);
      let merged = 0;
      const touched = new Set<string>();
      for (const app of moving) {
        const twin = staying.find((s) => s.normalizedRole === app.normalizedRole);
        if (twin) {
          await mergeApplication(tx, app.id, twin.id);
          touched.add(twin.id);
          merged++;
        } else {
          await tx.application.update({ where: { id: app.id }, data: { companyId: into.id } });
        }
      }
      await tx.company.delete({ where: { id: from.id } });
      for (const id of touched) await recomputeApplication(tx, id);
      return { mergedApplications: merged };
    },
    { timeout: 20_000 },
  );
}

/** Fold one application's history into another, then delete it. */
async function mergeApplication(tx: Tx, loserId: string, winnerId: string): Promise<void> {
  const [loser, winner] = await Promise.all([
    tx.application.findUniqueOrThrow({ where: { id: loserId }, select: { manualOverrideAt: true } }),
    tx.application.findUniqueOrThrow({ where: { id: winnerId }, select: { manualOverrideAt: true } }),
  ]);
  await tx.email.updateMany({ where: { applicationId: loserId }, data: { applicationId: winnerId } });
  // Each email belongs to one application, so (applicationId, emailId) can't collide.
  await tx.event.updateMany({ where: { applicationId: loserId }, data: { applicationId: winnerId } });

  // Keep reminder history (a SENT reminder must stay sent); drop exact duplicates.
  const winnerKeys = new Set(
    (await tx.reminder.findMany({ where: { applicationId: winnerId }, select: { kind: true, dueAt: true, leadHours: true } })).map(
      (r) => `${r.kind}|${r.dueAt.toISOString()}|${r.leadHours}`,
    ),
  );
  for (const r of await tx.reminder.findMany({ where: { applicationId: loserId }, select: { id: true, kind: true, dueAt: true, leadHours: true } })) {
    if (winnerKeys.has(`${r.kind}|${r.dueAt.toISOString()}|${r.leadHours}`)) await tx.reminder.delete({ where: { id: r.id } });
    else await tx.reminder.update({ where: { id: r.id }, data: { applicationId: winnerId } });
  }

  // A manual placement on either card survives: the latest one wins, as it would on one card.
  const overrides = [loser.manualOverrideAt, winner.manualOverrideAt].filter((d): d is Date => d !== null);
  const manualOverrideAt = overrides.length ? new Date(Math.max(...overrides.map((d) => d.getTime()))) : null;
  await tx.application.update({ where: { id: winnerId }, data: { manualOverrideAt } });
  await tx.application.delete({ where: { id: loserId } });
}

/** Rename a company; the new spelling becomes an alias, so future emails using it match. */
export async function renameCompany(userId: string, companyId: string, rawName: string): Promise<void> {
  const name = rawName.replace(/\s+/g, " ").trim();
  if (name.length < 1 || name.length > MAX_NAME) throw new CompanyValidationError(`Use 1 to ${MAX_NAME} characters.`);
  const normalizedName = normalizeCompanyName(name);
  if (!normalizedName) throw new CompanyValidationError("That name has no letters or digits.");

  await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    const company = await tx.company.findFirst({ where: { id: companyId, userId }, select: { id: true } });
    if (!company) throw new CompanyNotFoundError();
    const alias = await tx.companyAlias.findUnique({
      where: { userId_normalizedName: { userId, normalizedName } },
      select: { companyId: true, company: { select: { displayName: true } } },
    });
    if (alias && alias.companyId !== companyId) {
      throw new CompanyValidationError(`"${alias.company.displayName}" already uses that name. Merge the two instead.`);
    }
    await tx.company.update({ where: { id: companyId }, data: { displayName: name } });
    if (!alias) await tx.companyAlias.create({ data: { userId, companyId, normalizedName } });
  });
}
