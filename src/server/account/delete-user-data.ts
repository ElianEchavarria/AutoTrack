import { prisma } from "@/server/db";
import { getDecryptedGoogleTokens } from "@/server/auth/tokens";
import { withTimeout } from "@/server/queue/connection";
import { backfillQueue } from "@/server/queue/queues";

const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/**
 * Revoke our grant at Google so the user doesn't have to find AutoTrack in their
 * Google account settings. Revoking the refresh token revokes the whole grant.
 * Best-effort: a Google outage must never block a user from deleting their data.
 */
export async function revokeGoogleToken(token: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(GOOGLE_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }), // body, not query string: keep tokens out of URLs/logs
      signal: AbortSignal.timeout(5_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * "Disconnect Gmail and delete everything." Every user-owned table cascades from
 * User, so one delete removes applications, emails, events, reminders, sessions,
 * and encrypted tokens atomically.
 *
 * Phase 4 extends this to call gmail.users.stop for the push-notification watch.
 */
export async function deleteUserData(userId: string): Promise<{ googleRevoked: boolean }> {
  let googleRevoked = false;
  try {
    const tokens = await getDecryptedGoogleTokens(userId);
    const token = tokens?.refresh_token ?? tokens?.access_token;
    if (token) googleRevoked = await revokeGoogleToken(token);
  } catch {
    // Undecryptable token (e.g. rotated key): nothing to revoke, still delete.
  }

  // Best-effort and bounded: a Redis outage must not block deletion. A job already
  // running exits on its own once the user row is gone.
  await withTimeout(backfillQueue().remove(`backfill-${userId}`), 3_000, "Remove backfill job").catch(() => undefined);

  await prisma.user.delete({ where: { id: userId } });
  return { googleRevoked };
}
