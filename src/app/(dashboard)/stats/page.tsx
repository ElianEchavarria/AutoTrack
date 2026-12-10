import type { Metadata } from "next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { computeStats, NO_RESPONSE_DAYS, RESPONSE_GRACE_DAYS } from "@/server/stats/compute";
import { WeeklyChart } from "./weekly-chart";

export const metadata: Metadata = { title: "Stats" };

const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);
const daysText = (d: number | null) => (d === null ? "–" : d < 1 ? "< 1 day" : `${Math.round(d)} day${Math.round(d) === 1 ? "" : "s"}`);

function StatTile({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card className="gap-1 py-4">
      <CardHeader className="px-4">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-3xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      <CardContent className="px-4 text-xs text-muted-foreground">{detail}</CardContent>
    </Card>
  );
}

/** One row of a meter list: name, bar against the whole, figure. */
function MeterRow({ label, value, max, figure, title }: { label: string; value: number; max: number; figure: string; title: string }) {
  const width = max > 0 ? (value / max) * 100 : 0;
  return (
    <li className="grid grid-cols-[minmax(5.5rem,8rem)_minmax(4rem,1fr)_auto] items-center gap-3 text-sm" title={title}>
      <span className="truncate">{label}</span>
      <span className="h-6 overflow-hidden rounded-r bg-[var(--viz-track)]" aria-hidden>
        <span className="block h-full rounded-r bg-[var(--viz-mark)]" style={{ width: `${value > 0 ? Math.max(width, 1) : 0}%` }} />
      </span>
      <span className="text-right tabular-nums">{figure}</span>
    </li>
  );
}

export default async function StatsPage() {
  const user = await requireUser();
  const [applications, bySource] = await Promise.all([
    prisma.application.findMany({
      where: { userId: user.id },
      select: {
        status: true,
        appliedAt: true,
        createdAt: true,
        events: { select: { toStatus: true, source: true, occurredAt: true } },
      },
    }),
    prisma.email.groupBy({ by: ["classifiedBy"], where: { userId: user.id, classifiedBy: { not: null } }, _count: true }),
  ]);
  // A server component renders once per request, so "now" is the request time.
  // eslint-disable-next-line react-hooks/purity
  const s = computeStats(applications, new Date(Date.now()));
  const sources = { RULES: 0, LLM: 0, MANUAL: 0, ...Object.fromEntries(bySource.map((g) => [g.classifiedBy!, g._count])) };
  const classified = sources.RULES + sources.LLM + sources.MANUAL;

  if (s.total === 0) {
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Stats</h1>
        <p className="text-sm text-muted-foreground">Stats appear once AutoTrack has found some applications.</p>
      </div>
    );
  }

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Stats</h1>
        <p className="text-sm text-muted-foreground">{s.total} applications tracked</p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile
          label="Response rate"
          value={pct(s.responseRate)}
          detail={`${s.responded} of ${s.eligibleForResponse} applications older than ${RESPONSE_GRACE_DAYS} days got a reply`}
        />
        <StatTile label="Interview rate" value={pct(s.interviewRate)} detail={`${s.funnel[2]!.count} reached an interview`} />
        <StatTile
          label="First reply"
          value={daysText(s.durations[0]!.medianDays)}
          detail={s.durations[0]!.n ? `median over ${s.durations[0]!.n} replies` : "no replies yet"}
        />
        <StatTile label="No reply" value={String(s.noResponse21)} detail={`still in Applied after ${NO_RESPONSE_DAYS}+ days`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Funnel</CardTitle>
            <CardDescription>Applications that reached each stage or a later one</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="flex flex-col gap-2.5">
              {s.funnel.map((f) => (
                <MeterRow
                  key={f.stage}
                  label={f.label}
                  value={f.count}
                  max={s.total}
                  figure={`${f.count} · ${pct(f.share)}`}
                  title={`${f.label}: ${f.count} of ${s.total} applications (${pct(f.share)})`}
                />
              ))}
            </ol>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Applications per week</CardTitle>
            <CardDescription>By application date, last 12 weeks</CardDescription>
          </CardHeader>
          <CardContent>
            <WeeklyChart weeks={s.weekly} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Time per stage</CardTitle>
            <CardDescription>Median days between emails; manual moves are left out</CardDescription>
          </CardHeader>
          <CardContent>
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="pb-2 font-medium">Step</th>
                  <th className="pb-2 text-right font-medium">Median</th>
                  <th className="pb-2 text-right font-medium">Based on</th>
                </tr>
              </thead>
              <tbody>
                {s.durations.map((d) => (
                  <tr key={d.label} className="border-t">
                    <td className="py-2">{d.label}</td>
                    <td className="py-2 pl-2 text-right whitespace-nowrap tabular-nums">{daysText(d.medianDays)}</td>
                    <td className="py-2 pl-2 text-right whitespace-nowrap text-muted-foreground tabular-nums">
                      {d.n} application{d.n === 1 ? "" : "s"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Who classified your email</CardTitle>
            <CardDescription>{classified} emails scanned. Rules are free and instant; the AI only sees what they can&apos;t settle.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2.5">
              {(
                [
                  ["Rules", sources.RULES],
                  ["AI fallback", sources.LLM],
                  ["You (review)", sources.MANUAL],
                ] as const
              ).map(([label, n]) => (
                <MeterRow
                  key={label}
                  label={label}
                  value={n}
                  max={classified}
                  figure={`${n} · ${pct(classified ? n / classified : 0)}`}
                  title={`${label}: ${n} of ${classified} emails`}
                />
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
