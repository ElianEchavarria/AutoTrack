"use server";

import { revalidatePath } from "next/cache";
import { EmailClassification } from "@/generated/prisma/enums";
import { requireUser } from "@/server/auth/session";
import { errorFields, log } from "@/server/logger";
import { confirmReview, dismissReview, type RecruitingLabel, ReviewItemNotFoundError, ReviewValidationError } from "@/server/review/resolve";

export type ReviewActionResult = { ok: true } | { ok: false; error: string };

const RECRUITING = new Set<string>(Object.values(EmailClassification).filter((l) => l !== "NOT_RECRUITING"));

const isId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{10,40}$/i.test(v);
const isLabel = (v: unknown): v is RecruitingLabel => typeof v === "string" && RECRUITING.has(v);

async function run(fn: () => Promise<unknown>): Promise<ReviewActionResult> {
  try {
    await fn();
    revalidatePath("/review");
    revalidatePath("/board");
    return { ok: true };
  } catch (err) {
    if (err instanceof ReviewItemNotFoundError) return { ok: false, error: "This email was already reviewed." };
    if (err instanceof ReviewValidationError) return { ok: false, error: err.message };
    log.error("review.action_failed", errorFields(err));
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

// Server actions are public endpoints: validate every argument.
export async function confirmReviewAction(emailId: unknown, label: unknown, company: unknown, role: unknown): Promise<ReviewActionResult> {
  const user = await requireUser();
  if (!isId(emailId) || !isLabel(label) || typeof company !== "string" || (role !== null && typeof role !== "string")) {
    return { ok: false, error: "Invalid request." };
  }
  return run(() => confirmReview(user.id, emailId, { label, company, role }));
}

export async function dismissReviewAction(emailId: unknown): Promise<ReviewActionResult> {
  const user = await requireUser();
  if (!isId(emailId)) return { ok: false, error: "Invalid request." };
  return run(() => dismissReview(user.id, emailId));
}
