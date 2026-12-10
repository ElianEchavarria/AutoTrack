"use client";

import { Check, Sparkles, X } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { confirmReviewAction, dismissReviewAction } from "./actions";

export interface ReviewEmail {
  id: string;
  subject: string | null;
  from: string | null;
  receivedAt: string;
  suggestion: string;
  company: string;
  role: string;
  confidence: number | null;
  byAi: boolean;
}

const LABELS = [
  { value: "APPLIED", label: "Applied" },
  { value: "OA_INVITE", label: "Online assessment" },
  { value: "INTERVIEW", label: "Interview" },
  { value: "OFFER", label: "Offer" },
  { value: "REJECTION", label: "Rejected" },
] as const;

const field =
  "h-9 w-full rounded-md border bg-background px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

export function ReviewItem({ email, companiesListId }: { email: ReviewEmail; companiesListId: string }) {
  const ids = useId();
  const recruiting = LABELS.some((l) => l.value === email.suggestion);
  const [label, setLabel] = useState<string>(recruiting ? email.suggestion : "APPLIED");
  const [company, setCompany] = useState(email.company);
  const [role, setRole] = useState(email.role);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = (action: () => Promise<{ ok: true } | { ok: false; error: string }>) =>
    startTransition(async () => {
      setError(null);
      const result = await action();
      if (!result.ok) setError(result.error);
    });

  return (
    <Card aria-busy={pending} className={pending ? "opacity-60" : undefined}>
      <CardHeader>
        <CardTitle className="text-sm">{email.subject ?? "(no subject)"}</CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{email.from ?? "Unknown sender"}</span>
          <span aria-hidden>·</span>
          <span>{email.receivedAt}</span>
          <Badge variant="outline" className="gap-1">
            {email.byAi && <Sparkles className="size-3" aria-hidden />}
            {recruiting ? `Suggested: ${LABELS.find((l) => l.value === email.suggestion)?.label}` : "Probably not recruiting"}
            {email.confidence != null && ` · ${Math.round(email.confidence * 100)}%`}
          </Badge>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            submit(() => confirmReviewAction(email.id, label, company, role || null));
          }}
        >
          <label className="grid gap-1 text-xs font-medium" htmlFor={`${ids}-label`}>
            Stage
            <select id={`${ids}-label`} className={field} value={label} onChange={(e) => setLabel(e.target.value)} disabled={pending}>
              {LABELS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium" htmlFor={`${ids}-company`}>
            Company
            <input
              id={`${ids}-company`}
              className={field}
              list={companiesListId}
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              required
              maxLength={80}
              disabled={pending}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium" htmlFor={`${ids}-role`}>
            <span className="whitespace-nowrap">
              Role <span className="font-normal text-muted-foreground">(optional)</span>
            </span>
            <input id={`${ids}-role`} className={field} value={role} onChange={(e) => setRole(e.target.value)} maxLength={120} disabled={pending} />
          </label>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending || !company.trim()}>
              <Check aria-hidden /> Add to board
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => submit(() => dismissReviewAction(email.id))}>
              <X aria-hidden /> Not recruiting
            </Button>
          </div>
        </form>
        {error && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
