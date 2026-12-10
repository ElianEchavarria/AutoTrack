"use client";

import { useState } from "react";

const label = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * Applications per week: one series, so no legend (the card title names it). Columns
 * grow from a hairline baseline; each column is its own hover/focus target and the
 * tallest is labelled directly. The same numbers are in the table below the chart.
 */
export function WeeklyChart({ weeks }: { weeks: { weekStart: string; count: number }[] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...weeks.map((w) => w.count));
  const peak = weeks.reduce((best, w, i) => (w.count > (weeks[best]?.count ?? -1) ? i : best), 0);
  const fmt = (w: { weekStart: string }) => label.format(new Date(`${w.weekStart}T00:00:00Z`));

  return (
    <div>
      <div className="relative h-44 pt-5" onPointerLeave={() => setActive(null)}>
        <div className="absolute inset-x-0 bottom-0 h-px bg-[var(--viz-grid)]" aria-hidden />
        <div className="flex h-full items-end gap-[2px]">
          {weeks.map((w, i) => {
            const h = w.count === 0 ? 0 : Math.max(4, (w.count / max) * 100);
            return (
              <button
                key={w.weekStart}
                type="button"
                className="group relative flex h-full flex-1 items-end justify-center outline-none"
                aria-label={`Week of ${fmt(w)}: ${w.count} application${w.count === 1 ? "" : "s"}`}
                onPointerEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
              >
                <span
                  className="block w-full max-w-6 rounded-t bg-[var(--viz-mark)] transition-colors group-hover:bg-[var(--viz-mark-hover)] group-focus-visible:bg-[var(--viz-mark-hover)]"
                  style={{ height: `${h}%` }}
                />
                {i === peak && w.count > 0 && active === null && (
                  <span className="absolute text-xs font-medium tabular-nums text-foreground" style={{ bottom: `calc(${h}% + 4px)` }}>
                    {w.count}
                  </span>
                )}
                {active === i && (
                  <span
                    role="tooltip"
                    className="pointer-events-none absolute z-10 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs shadow-md"
                    style={{ bottom: `calc(${h}% + 6px)` }}
                  >
                    <strong className="tabular-nums">{w.count}</strong> <span className="text-muted-foreground">· week of {fmt(w)}</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted-foreground" aria-hidden>
        <span>{fmt(weeks[0]!)}</span>
        <span>{fmt(weeks[Math.floor(weeks.length / 2)]!)}</span>
        <span>This week</span>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-muted-foreground">Show as table</summary>
        <table className="mt-2 w-full text-left">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Week of</th>
              <th className="py-1 text-right font-medium">Applications</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.weekStart} className="border-t">
                <td className="py-1">{fmt(w)}</td>
                <td className="py-1 text-right tabular-nums">{w.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
