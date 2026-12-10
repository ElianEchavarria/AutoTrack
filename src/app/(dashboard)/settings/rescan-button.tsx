"use client";

import { RefreshCw } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { rescanAction } from "./actions";

/** Re-runs the 90-day scan. Safe to press repeatedly: already-processed emails are skipped. */
export function RescanButton({ disabled }: { disabled: boolean }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex items-center gap-3">
      <Button
        variant="outline"
        size="sm"
        disabled={disabled || pending}
        onClick={() =>
          startTransition(async () => {
            const result = await rescanAction();
            setError(result.ok ? null : (result.error ?? "Failed"));
          })
        }
      >
        <RefreshCw className={pending ? "animate-spin" : undefined} />
        {disabled ? "Scan in progress" : "Re-scan last 90 days"}
      </Button>
      {error && <span className="text-sm text-destructive">{error}</span>}
    </div>
  );
}
