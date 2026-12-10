"use server";

import { revalidatePath } from "next/cache";
import { signOut } from "@/auth";
import { gmailConnectionState } from "@/server/auth/google";
import { getGoogleAccount } from "@/server/auth/tokens";
import { errorFields, log } from "@/server/logger";
import { enqueueBackfill } from "@/server/queue/queues";
import { deleteUserData } from "@/server/account/delete-user-data";
import { requireUser } from "@/server/auth/session";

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
