import { redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "@/auth";

export type SessionUser = { id: string; name: string | null; email: string; image: string | null };

/**
 * Resolve the signed-in user or redirect to the landing page.
 *
 * Call this in every page *and* every server action. Layout checks alone are not a
 * security boundary: server actions are public POST endpoints.
 * `cache` dedupes the session lookup within one request.
 */
export const requireUser = cache(async (): Promise<SessionUser> => {
  const session = await auth();
  const user = session?.user;
  if (!user?.id || !user.email) redirect("/");
  return { id: user.id, name: user.name ?? null, email: user.email, image: user.image ?? null };
});
