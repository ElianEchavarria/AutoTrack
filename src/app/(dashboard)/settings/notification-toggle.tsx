"use client";

import { useOptimistic, useTransition } from "react";
import { setNotificationPrefAction } from "./actions";

export function NotificationToggle({
  pref,
  enabled,
  label,
  description,
}: {
  pref: "remindersEnabled" | "digestEnabled";
  enabled: boolean;
  label: string;
  description: string;
}) {
  const [pending, startTransition] = useTransition();
  const [checked, setChecked] = useOptimistic(enabled);

  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        aria-label={label}
        className="mt-0.5 size-4 accent-foreground"
        checked={checked}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.checked;
          startTransition(async () => {
            setChecked(next);
            await setNotificationPrefAction(pref, next);
          });
        }}
      />
      <span>
        <span className="font-medium">{label}</span>
        <span className="block text-muted-foreground">{description}</span>
      </span>
    </label>
  );
}
