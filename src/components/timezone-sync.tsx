"use client";

import { useEffect } from "react";
import { setTimezoneAction } from "@/app/(dashboard)/settings/actions";

/** Records the browser's time zone so reminders and the Monday digest use local time. Renders nothing. */
export function TimezoneSync({ current }: { current: string }) {
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone && zone !== current) void setTimezoneAction(zone);
  }, [current]);
  return null;
}
