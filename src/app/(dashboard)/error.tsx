"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/** Catches errors in a dashboard page without losing the navigation around it. */
export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = typeof error === "object" && error && "digest" in error ? String(error.digest) : null;
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" className="flex max-w-md flex-col items-start gap-3 rounded-xl border bg-card p-6">
      <h1 className="text-lg font-semibold">Something went wrong</h1>
      <p className="text-sm text-muted-foreground">
        This page couldn&apos;t load. Your data is safe; try again, and if it keeps happening, check that the database is running.
        {digest && <span className="mt-1 block font-mono text-xs">Reference: {digest}</span>}
      </p>
      <Button onClick={() => retry()}>Try again</Button>
    </div>
  );
}
