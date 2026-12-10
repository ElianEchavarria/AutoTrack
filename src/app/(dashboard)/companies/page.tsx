import type { Metadata } from "next";
import { requireUser } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { CompanyRow } from "./company-row";

export const metadata: Metadata = { title: "Companies" };

export default async function CompaniesPage() {
  const user = await requireUser();
  const companies = await prisma.company.findMany({
    where: { userId: user.id },
    select: {
      id: true,
      displayName: true,
      domain: true,
      aliases: { select: { normalizedName: true }, orderBy: { createdAt: "asc" } },
      _count: { select: { applications: true } },
    },
    orderBy: { displayName: "asc" },
  });
  const options = companies.map((c) => ({ id: c.id, name: c.displayName }));

  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Companies</h1>
        <p className="text-sm text-muted-foreground">
          {companies.length} compan{companies.length === 1 ? "y" : "ies"}. If the same employer appears twice, merge them:
          every name either one was known by will point to the one you keep.
        </p>
      </div>
      {companies.length === 0 ? (
        <p className="text-sm text-muted-foreground">No companies yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {companies.map((c) => (
            <CompanyRow
              key={c.id}
              company={{
                id: c.id,
                name: c.displayName,
                domain: c.domain,
                applications: c._count.applications,
                aliases: c.aliases.map((a) => a.normalizedName),
              }}
              others={options.filter((o) => o.id !== c.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
