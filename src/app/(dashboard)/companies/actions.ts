"use server";

import { revalidatePath } from "next/cache";
import { CompanyNotFoundError, CompanyValidationError, mergeCompanies, renameCompany } from "@/server/applications/companies";
import { requireUser } from "@/server/auth/session";
import { errorFields, log } from "@/server/logger";

export type CompanyActionResult = { ok: true; message?: string } | { ok: false; error: string };

const isId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{10,40}$/i.test(v);

async function run(fn: () => Promise<string | undefined>): Promise<CompanyActionResult> {
  try {
    const message = await fn();
    revalidatePath("/companies");
    revalidatePath("/board");
    return { ok: true, message };
  } catch (err) {
    if (err instanceof CompanyNotFoundError) return { ok: false, error: "That company no longer exists. Refresh the page." };
    if (err instanceof CompanyValidationError) return { ok: false, error: err.message };
    log.error("companies.action_failed", errorFields(err));
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

// Server actions are public endpoints: validate every argument.
export async function mergeCompaniesAction(fromId: unknown, intoId: unknown): Promise<CompanyActionResult> {
  const user = await requireUser();
  if (!isId(fromId) || !isId(intoId)) return { ok: false, error: "Invalid request." };
  return run(async () => {
    const { mergedApplications } = await mergeCompanies(user.id, fromId, intoId);
    return mergedApplications > 0 ? `Merged, and combined ${mergedApplications} matching application${mergedApplications === 1 ? "" : "s"}.` : "Merged.";
  });
}

export async function renameCompanyAction(companyId: unknown, name: unknown): Promise<CompanyActionResult> {
  const user = await requireUser();
  if (!isId(companyId) || typeof name !== "string") return { ok: false, error: "Invalid request." };
  return run(async () => {
    await renameCompany(user.id, companyId, name);
    return undefined;
  });
}
