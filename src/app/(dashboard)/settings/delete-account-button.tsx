"use client";

import { Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { deleteAccountAction } from "./actions";

/** Two-step confirm: destructive and irreversible, so it should never be a single misclick. */
export function DeleteAccountButton() {
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();

  if (!confirming) {
    return (
      <Button variant="destructive" onClick={() => setConfirming(true)}>
        <Trash2 /> Disconnect Gmail and delete all data
      </Button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm font-medium">This permanently deletes everything. It cannot be undone.</p>
      <Button
        variant="destructive"
        disabled={pending}
        onClick={() => startTransition(() => deleteAccountAction())}
      >
        {pending ? "Deleting..." : "Yes, delete everything"}
      </Button>
      <Button variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    </div>
  );
}
