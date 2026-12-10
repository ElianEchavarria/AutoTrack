import type { Metadata } from "next";
import type { SyncStatus } from "@/generated/prisma/enums";
import { GMAIL_DISCONNECTED_COPY, GmailStatusBadge } from "@/components/gmail-status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { gmailConnectionState, parseScopes } from "@/server/auth/google";
import { requireUser } from "@/server/auth/session";
import { getGoogleAccount } from "@/server/auth/tokens";
import { prisma } from "@/server/db";
import { DeleteAccountButton } from "./delete-account-button";
import { NotificationToggle } from "./notification-toggle";
import { RescanButton } from "./rescan-button";
import { env } from "@/lib/env";

export const metadata: Metadata = { title: "Settings" };

const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

const SYNC_LABEL = {
  NOT_STARTED: "Not started",
  QUEUED: "Queued",
  BACKFILLING: "Scanning the last 90 days...",
  ACTIVE: "Up to date",
  ERROR: "Error",
} as const satisfies Record<SyncStatus, string>;

export default async function SettingsPage() {
  const user = await requireUser();
  const [account, sync, prefs] = await Promise.all([
    getGoogleAccount(user.id),
    prisma.gmailSync.findUnique({ where: { userId: user.id } }),
    prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { remindersEnabled: true, digestEnabled: true, timezone: true },
    }),
  ]);
  const pushActive = !!env.GMAIL_PUBSUB_TOPIC && !!sync?.watchExpiresAt && sync.watchExpiresAt > new Date();
  const gmail = gmailConnectionState(account);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

      <Card>
        <CardHeader>
          <CardTitle>Gmail connection</CardTitle>
          <CardDescription>AutoTrack only ever has read-only access to your mailbox.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex items-center gap-3">
            <GmailStatusBadge state={gmail} />
            {!gmail.connected && <span className="text-muted-foreground">{GMAIL_DISCONNECTED_COPY[gmail.reason]}</span>}
          </div>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5">
            <dt className="text-muted-foreground">Account</dt>
            <dd>{user.email}</dd>
            <dt className="text-muted-foreground">Granted scopes</dt>
            <dd className="font-mono text-xs break-all">{parseScopes(account?.scope).join(", ") || "none"}</dd>
            <dt className="text-muted-foreground">Sync</dt>
            <dd>
              {SYNC_LABEL[sync?.status ?? "NOT_STARTED"]}
              {sync?.lastSyncedAt && ` · last synced ${dateTime.format(sync.lastSyncedAt)}`}
              {sync?.status === "ERROR" && sync.lastError && <span className="block text-destructive">{sync.lastError}</span>}
            </dd>
            {sync?.status === "ACTIVE" && (
              <>
                <dt className="text-muted-foreground">New mail</dt>
                <dd>
                  {pushActive
                    ? "Real time (Gmail push notifications)"
                    : `Checked every ${env.SYNC_POLL_MINUTES} minute${env.SYNC_POLL_MINUTES === 1 ? "" : "s"}`}
                </dd>
              </>
            )}
          </dl>
          {gmail.connected && (
            <RescanButton disabled={sync?.status === "BACKFILLING"} />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Email notifications</CardTitle>
          <CardDescription>
            Sent by AutoTrack to {user.email}. Times are shown in {prefs.timezone.replace(/_/g, " ")}.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <NotificationToggle
            pref="remindersEnabled"
            enabled={prefs.remindersEnabled}
            label="Deadline reminders"
            description="48 and 24 hours before an online assessment is due or an interview starts."
          />
          <NotificationToggle
            pref="digestEnabled"
            enabled={prefs.digestEnabled}
            label="Weekly digest"
            description="Monday morning: applications sent, pending OAs, and companies that haven't replied in 21+ days."
          />
        </CardContent>
      </Card>

      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle>Delete my data</CardTitle>
          <CardDescription>
            Revokes AutoTrack&apos;s Gmail access at Google and permanently deletes your account, applications,
            email metadata, and reminders.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DeleteAccountButton />
        </CardContent>
      </Card>
    </div>
  );
}
