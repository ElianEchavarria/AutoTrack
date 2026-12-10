import { Inbox } from "lucide-react";
import type { Metadata } from "next";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { ReviewItem, type ReviewEmail } from "./review-item";

export const metadata: Metadata = { title: "Needs review" };

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const COMPANIES_LIST_ID = "review-companies";

/** Emails the classifier (rules, then the LLM) wasn't confident about. Nothing here touches the board until confirmed. */
export default async function ReviewPage() {
  const user = await requireUser();
  const [pending, companies] = await Promise.all([
    prisma.email.findMany({
      where: { userId: user.id, reviewStatus: "PENDING" },
      select: {
        id: true,
        subject: true,
        fromAddress: true,
        receivedAt: true,
        classification: true,
        confidence: true,
        classifiedBy: true,
        extractedCompany: true,
        extractedRole: true,
      },
      orderBy: { receivedAt: "desc" },
    }),
    prisma.company.findMany({ where: { userId: user.id }, select: { displayName: true }, orderBy: { displayName: "asc" } }),
  ]);

  const items: ReviewEmail[] = pending.map((e) => ({
    id: e.id,
    subject: e.subject,
    from: e.fromAddress,
    receivedAt: dateFormat.format(e.receivedAt),
    suggestion: e.classification ?? "NOT_RECRUITING",
    company: e.extractedCompany ?? "",
    role: e.extractedRole ?? "",
    confidence: e.confidence,
    byAi: e.classifiedBy === "LLM",
  }));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Needs review</h1>
        <p className="text-sm text-muted-foreground">
          Emails AutoTrack wasn&apos;t confident about. Nothing here changes your board until you add it.
          {items.length > 0 && ` ${items.length} waiting.`}
        </p>
      </div>

      {items.length === 0 ? (
        <Card className="items-center py-12 text-center">
          <Inbox className="size-8 text-muted-foreground" />
          <CardHeader>
            <CardTitle>All caught up</CardTitle>
            <CardDescription>No emails are waiting for your review.</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <>
          <datalist id={COMPANIES_LIST_ID}>
            {companies.map((c) => (
              <option key={c.displayName} value={c.displayName} />
            ))}
          </datalist>
          <ul className="flex flex-col gap-3">
            {items.map((email) => (
              <li key={email.id}>
                <ReviewItem email={email} companiesListId={COMPANIES_LIST_ID} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
