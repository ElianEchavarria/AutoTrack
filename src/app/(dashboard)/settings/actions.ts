"use server";

import { revalidatePath } from "next/cache";
import { signOut } from "@/auth";
import { gmailConnectionState } from "@/server/auth/google";
import { getGoogleAccount } from "@/server/auth/tokens";
import { errorFields, log } from "@/server/logger";
import { enqueueBackfill } from "@/server/queue/queues";
import { deleteUserData } from "@/server/account/delete-user-data";
import { requireUser } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { isValidTimeZone } from "@/server/digest/schedule";

export async function deleteAccountAction(): Promise<void> {
  const user = await requireUser();
  await deleteUserData(user.id);
  // Session row is already gone via cascade; this clears the cookie and redirects.
  await signOut({ redirectTo: "/?deleted=1" });
}

export async function rescanAction(): Promise<{ ok: boolean; error?: string }> {
  const user = await requireUser();
  if (!gmailConnectionState(await getGoogleAccount(user.id)).connected) {
    return { ok: false, error: "Connect Gmail first." };
  }
  try {
    await enqueueBackfill(user.id);
  } catch (err) {
    log.error("rescan.enqueue_failed", { userId: user.id, ...errorFields(err) });
    return { ok: false, error: "Couldn't start the scan. Is the background worker running?" };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function setNotificationPrefAction(
  pref: "remindersEnabled" | "digestEnabled",
  enabled: boolean,
): Promise<{ ok: boolean }> {
  const user = await requireUser();
  if ((pref !== "remindersEnabled" && pref !== "digestEnabled") || typeof enabled !== "boolean") return { ok: false };
  await prisma.user.update({ where: { id: user.id }, data: { [pref]: enabled } });
  // Turning reminders off cancels what's queued; turning them back on only affects new deadlines.
  if (pref === "remindersEnabled" && !enabled) {
    await prisma.reminder.updateMany({ where: { userId: user.id, status: "PENDING" }, data: { status: "CANCELLED" } });
  }
  revalidatePath("/settings");
  return { ok: true };
}

/** Called once from the browser so reminder and digest times use the user's own clock. */
export async function setTimezoneAction(timeZone: string): Promise<void> {
  const user = await requireUser();
  if (typeof timeZone !== "string" || timeZone.length > 64 || !isValidTimeZone(timeZone)) return;
  await prisma.user.updateMany({ where: { id: user.id, NOT: { timezone: timeZone } }, data: { timezone: timeZone } });
}
