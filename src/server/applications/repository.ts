import { syncReminders } from "@/server/reminders/sync";
import type { Prisma } from "@/generated/prisma/client";
import { companyMatchKey, normalizeCompanyName, normalizeRole, sameRole, UNKNOWN_ROLE } from "./normalize";
import { deriveApplicationState } from "./status";

export type Tx = Prisma.TransactionClient;

/**
 * Serialize all application writes for one user, across processes (web + worker).
 * A transaction-scoped advisory lock is released automatically on commit/rollback, and
 * removes the race where two emails from a brand-new company both try to create it.
 */
export async function lockUser(tx: Tx, userId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`autotrack:user:${userId}`}))`;
}

/**
 * "Riotgames" (from a domain) is replaced by "Riot Games" (from a sentence) once we see
 * it: same match key, and the new spelling has word breaks the old one lacks.
 */
async function maybeImproveDisplayName(tx: Tx, companyId: string, candidate: string): Promise<void> {
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { displayName: true } });
  const current = company.displayName;
  const better = !/\s/.test(current) && /\s/.test(candidate) && companyMatchKey(current) === companyMatchKey(candidate);
  if (better) await tx.company.update({ where: { id: companyId }, data: { displayName: candidate } });
}

/**
 * Find a company by any of its known names (exactly, then by loose match key), else by
 * the employer's email domain, else create it. Every name we see becomes an alias, so
 * future emails match directly.
 */
export async function resolveCompany(tx: Tx, userId: string, name: string, domain: string | null): Promise<string> {
  const normalizedName = normalizeCompanyName(name);

  const alias = await tx.companyAlias.findUnique({
    where: { userId_normalizedName: { userId, normalizedName } },
    select: { companyId: true, company: { select: { domain: true } } },
  });
  if (alias) {
    if (domain && !alias.company.domain) await tx.company.update({ where: { id: alias.companyId }, data: { domain } });
    return alias.companyId;
  }

  // A user has at most a few hundred aliases; comparing keys in memory is simplest.
  const key = companyMatchKey(name);
  const aliases = await tx.companyAlias.findMany({ where: { userId }, select: { companyId: true, normalizedName: true } });
  const loose = key ? aliases.find((a) => companyMatchKey(a.normalizedName) === key) : undefined;
  if (loose) {
    await tx.companyAlias.create({ data: { userId, companyId: loose.companyId, normalizedName } });
    await maybeImproveDisplayName(tx, loose.companyId, name);
    return loose.companyId;
  }

  if (domain) {
    const byDomain = await tx.company.findFirst({ where: { userId, domain }, select: { id: true } });
    if (byDomain) {
      await tx.companyAlias.create({ data: { userId, companyId: byDomain.id, normalizedName } });
      await maybeImproveDisplayName(tx, byDomain.id, name);
      return byDomain.id;
    }
  }

  const company = await tx.company.create({
    data: { userId, displayName: name, domain, aliases: { create: { userId, normalizedName } } },
    select: { id: true },
  });
  return company.id;
}

/**
 * Match an email to an application at a company:
 *  - same normalized role, or a near-identical one -> that application
 *  - no role in the email (typical for rejections) -> the most recently active application
 *  - a role, and the company's only application has an unknown role -> fill the role in
 *  - otherwise -> a new application
 * (Emails in an already-matched Gmail thread skip this: see processMessage.)
 */
export async function findOrCreateApplication(tx: Tx, userId: string, companyId: string, role: string | null): Promise<{ id: string }> {
  const normalizedRole = normalizeRole(role);
  const existing = await tx.application.findMany({
    where: { userId, companyId },
    select: { id: true, normalizedRole: true },
    orderBy: [{ lastEmailAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
  });

  if (!normalizedRole) {
    if (existing[0]) return { id: existing[0].id };
    return tx.application.create({
      data: { userId, companyId, role: UNKNOWN_ROLE, normalizedRole: "", origin: "EMAIL" },
      select: { id: true },
    });
  }

  const exact = existing.find((a) => a.normalizedRole === normalizedRole) ?? existing.find((a) => sameRole(a.normalizedRole, normalizedRole));
  if (exact) return { id: exact.id };

  if (existing.length === 1 && existing[0]!.normalizedRole === "") {
    return tx.application.update({ where: { id: existing[0]!.id }, data: { role: role!, normalizedRole }, select: { id: true } });
  }

  return tx.application.create({
    data: { userId, companyId, role: role!, normalizedRole, origin: "EMAIL" },
    select: { id: true },
  });
}

/** Re-derive status and denormalized fields from the event log. Call inside lockUser. */
export async function recomputeApplication(tx: Tx, applicationId: string, now = new Date()): Promise<void> {
  const app = await tx.application.findUniqueOrThrow({
    where: { id: applicationId },
    select: { manualOverrideAt: true, events: { select: { toStatus: true, source: true, occurredAt: true, createdAt: true } } },
  });
  const state = deriveApplicationState(app.events, app.manualOverrideAt !== null);
  if (!state) return;

  const deadline = await tx.email.aggregate({
    where: { applicationId, extractedDeadline: { gt: now } },
    _min: { extractedDeadline: true },
  });

  await tx.application.update({
    where: { id: applicationId },
    data: {
      status: state.status,
      appliedAt: state.appliedAt,
      lastEmailAt: state.lastEmailAt,
      nextDeadline: deadline._min.extractedDeadline,
    },
  });
  await syncReminders(tx, applicationId, now);
}
