import type { Metadata } from "next";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BOARD_COLUMNS } from "@/lib/application-status";
import { requireUser } from "@/server/auth/session";
import { prisma } from "@/server/db";

export const metadata: Metadata = { title: "Stats" };

/** Phase 1: counts per stage. Phase 5 adds response rate, time-per-stage, and the funnel chart. */
export default async function StatsPage() {
  const user = await requireUser();
  const grouped = await prisma.application.groupBy({
    by: ["status"],
    where: { userId: user.id },
    _count: { _all: true },
  });
  const counts = new Map(grouped.map((g) => [g.status, g._count._all]));
  const total = grouped.reduce((sum, g) => sum + g._count._all, 0);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Stats</h1>
        <p className="text-sm text-muted-foreground">{total} applications in total</p>
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {BOARD_COLUMNS.map((c) => (
          <Card key={c.status}>
            <CardHeader>
              <CardDescription>{c.label}</CardDescription>
              <CardTitle className="text-3xl tabular-nums">{counts.get(c.status) ?? 0}</CardTitle>
            </CardHeader>
          </Card>
        ))}
      </div>
    </div>
  );
}
