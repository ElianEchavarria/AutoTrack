"use server";

import { revalidatePath } from "next/cache";
import { ApplicationStatus } from "@/generated/prisma/enums";
import { ApplicationNotFoundError, moveApplication, resetToAutomatic } from "@/server/applications/manual";
import { requireUser } from "@/server/auth/session";
import { errorFields, log } from "@/server/logger";

export type ActionResult = { ok: true } | { ok: false; error: string };

const STATUSES = new Set<string>(Object.values(ApplicationStatus));

// Server actions are public endpoints: validate every argument, trust nothing from the client.
function isApplicationStatus(value: unknown): value is ApplicationStatus {
  return typeof value === "string" && STATUSES.has(value);
}

function isId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9]{10,40}$/i.test(value);
}

async function run(fn: () => Promise<void>): Promise<ActionResult> {
  try {
    await fn();
    revalidatePath("/board");
    return { ok: true };
  } catch (err) {
    if (err instanceof ApplicationNotFoundError) return { ok: false, error: "That application no longer exists." };
    log.error("board.action_failed", errorFields(err));
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

export async function moveApplicationAction(applicationId: unknown, status: unknown): Promise<ActionResult> {
  const user = await requireUser();
  if (!isId(applicationId) || !isApplicationStatus(status)) return { ok: false, error: "Invalid request." };
  return run(() => moveApplication(user.id, applicationId, status));
}

export async function resetToAutomaticAction(applicationId: unknown): Promise<ActionResult> {
  const user = await requireUser();
  if (!isId(applicationId)) return { ok: false, error: "Invalid request." };
  return run(() => resetToAutomatic(user.id, applicationId));
}
