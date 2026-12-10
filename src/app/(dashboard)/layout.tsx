import { LogOut } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { signOut } from "@/auth";
import { AppNav } from "@/components/app-nav";
import { GmailStatusBadge } from "@/components/gmail-status-badge";
import { TimezoneSync } from "@/components/timezone-sync";
import { Button } from "@/components/ui/button";
import { gmailConnectionState } from "@/server/auth/google";
import { requireUser } from "@/server/auth/session";
import { getGoogleAccount } from "@/server/auth/tokens";
import { prisma } from "@/server/db";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [account, reviewCount, prefs] = await Promise.all([
    getGoogleAccount(user.id),
    prisma.email.count({ where: { userId: user.id, reviewStatus: "PENDING" } }),
    prisma.user.findUnique({ where: { id: user.id }, select: { timezone: true } }),
  ]);

  async function signOutAction() {
    "use server";
    await signOut({ redirectTo: "/" });
  }

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <TimezoneSync current={prefs?.timezone ?? "UTC"} />
      <aside className="flex flex-col gap-6 border-b bg-card px-3 py-4 md:w-60 md:border-r md:border-b-0">
        <Link href="/board" className="px-3 text-base font-semibold tracking-tight">
          AutoTrack
        </Link>
        <AppNav reviewCount={reviewCount} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-end gap-3 border-b px-6">
          <GmailStatusBadge state={gmailConnectionState(account)} />
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            {user.image && (
              <Image src={user.image} alt="" width={24} height={24} className="rounded-full" />
            )}
            <span className="hidden sm:inline">{user.email}</span>
          </div>
          <form action={signOutAction}>
            <Button variant="ghost" size="icon" type="submit" aria-label="Sign out">
              <LogOut />
            </Button>
          </form>
        </header>
        <main className="flex-1 px-6 py-6">{children}</main>
      </div>
    </div>
  );
}
