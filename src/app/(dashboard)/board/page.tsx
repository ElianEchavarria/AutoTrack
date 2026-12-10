import { AlertTriangle } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { SyncProgress } from "@/components/sync-status";
import { deriveAutoStatus } from "@/server/applications/status";
import { requireUser } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { KanbanBoard } from "./kanban-board";
import type { BoardCard } from "./types";

export const metadata: Metadata = { title: "Board" };

export default async function BoardPage() {
  const user = await requireUser();
  const [applications, sync] = await Promise.all([
    prisma.application.findMany({
      where: { userId: user.id },
      select: {
        id: true,
        role: true,
        status: true,
        appliedAt: true,
        manualOverrideAt: true,
        nextDeadline: true,
        company: { select: { displayName: true } },
        events: { select: { toStatus: true, source: true, occurredAt: true, createdAt: true } },
      },
      orderBy: [{ lastEmailAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
    }),
    prisma.gmailSync.findUnique({ where: { userId: user.id } }),
  ]);

  // A server component renders once per request, so "now" is the request time.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const cards: BoardCard[] = applications.map((app) => {
    // While a card is manually placed, surface what newer email evidence says instead of hiding it.
    const autoStatus = app.manualOverrideAt ? deriveAutoStatus(app.events) : null;
    const upcoming = app.nextDeadline && app.nextDeadline.getTime() > now ? app.nextDeadline : null;
    const newerAuto = app.events.some((e) => e.source === "AUTO" && app.manualOverrideAt && e.occurredAt > app.manualOverrideAt);
    return {
      id: app.id,
      company: app.company.displayName,
      role: app.role,
      status: app.status,
      appliedAt: app.appliedAt?.toISOString() ?? null,
      nextDeadline: upcoming ? upcoming.toISOString() : null,
      deadlineSoon: upcoming !== null && upcoming.getTime() - now < 48 * 3600 * 1000,
      manual: app.manualOverrideAt !== null,
      suggestedStatus: autoStatus && newerAuto && autoStatus !== app.status ? autoStatus : null,
    };
  });

  const scanning = sync?.status === "QUEUED" || sync?.status === "BACKFILLING";

  return (
    <div className="flex h-full flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Applications</h1>
        <p className="text-sm text-muted-foreground">
          {cards.length === 0
            ? scanning
              ? "Applications will appear here as AutoTrack finds them."
              : "No applications yet. AutoTrack adds them as recruiting emails arrive."
            : `${cards.length} application${cards.length === 1 ? "" : "s"} · drag a card to correct its stage`}
        </p>
      </div>

      {scanning && sync && (
        <SyncProgress status={sync.status as "QUEUED" | "BACKFILLING"} processed={sync.backfillProcessed} total={sync.backfillTotal} />
      )}
      {sync?.status === "ERROR" && (
        <p role="alert" className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          <AlertTriangle className="size-4" />
          {sync.lastError ?? "Sync failed."}{" "}
          <Link href="/settings" className="font-medium underline">
            Settings
          </Link>
        </p>
      )}

      <KanbanBoard cards={cards} />
    </div>
  );
}
