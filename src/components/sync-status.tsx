"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Shows backfill progress and re-renders the page every few seconds while a scan is
 * running, so cards appear as they're found. Polling is fine at this scale; Phase 4's
 * push pipeline doesn't need it (changes there are infrequent).
 */
export function SyncProgress({ status, processed, total }: { status: "QUEUED" | "BACKFILLING"; processed: number; total: number | null }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [router]);

  const pct = total ? Math.round((processed / Math.max(total, 1)) * 100) : null;
  return (
    <div role="status" className="flex items-center gap-3 rounded-lg border bg-card px-4 py-3 text-sm">
      <Loader2 className="size-4 animate-spin text-muted-foreground" />
      <div className="flex-1">
        <p className="font-medium">
          {status === "QUEUED" ? "Starting your inbox scan..." : "Scanning the last 90 days of email"}
        </p>
        {total !== null && (
          <div className="mt-1.5 flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
            </div>
            <span className="text-xs text-muted-foreground tabular-nums">
              {processed.toLocaleString()} / {total.toLocaleString()}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
