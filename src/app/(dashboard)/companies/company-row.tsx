"use client";

import { Check, Merge, Pencil, X } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { mergeCompaniesAction, renameCompanyAction } from "./actions";

interface Company {
  id: string;
  name: string;
  domain: string | null;
  applications: number;
  aliases: string[];
}

export function CompanyRow({ company, others }: { company: Company; others: { id: string; name: string }[] }) {
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(company.name);
  const [target, setTarget] = useState("");
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const rename = () =>
    startTransition(async () => {
      const result = await renameCompanyAction(company.id, name);
      if (result.ok) setEditing(false);
      setStatus(result.ok ? null : { ok: false, text: result.error });
    });

  const merge = () => {
    const into = others.find((o) => o.id === target);
    if (!into) return;
    if (!window.confirm(`Merge "${company.name}" into "${into.name}"? Its applications and names move to "${into.name}".`)) return;
    startTransition(async () => {
      const result = await mergeCompaniesAction(company.id, target);
      setStatus(result.ok ? { ok: true, text: result.message ?? "Merged." } : { ok: false, text: result.error });
    });
  };

  const extraNames = company.aliases.filter((a) => a !== company.name.toLowerCase());

  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        {editing ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              rename();
            }}
          >
            <input
              aria-label={`New name for ${company.name}`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              autoFocus
              className="h-8 rounded-md border bg-background px-2 text-sm"
            />
            <Button type="submit" size="icon" variant="ghost" disabled={pending} aria-label="Save name">
              <Check />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Cancel"
              onClick={() => {
                setEditing(false);
                setName(company.name);
              }}
            >
              <X />
            </Button>
          </form>
        ) : (
          <div className="flex items-center gap-1.5">
            <span className="font-medium">{company.name}</span>
            <Button type="button" size="icon" variant="ghost" className="size-7" aria-label={`Rename ${company.name}`} onClick={() => setEditing(true)}>
              <Pencil className="size-3.5" />
            </Button>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {company.applications} application{company.applications === 1 ? "" : "s"}
          {company.domain && ` · ${company.domain}`}
          {extraNames.length > 0 && ` · also known as ${extraNames.slice(0, 3).join(", ")}${extraNames.length > 3 ? "…" : ""}`}
        </p>
        {status && <p className={status.ok ? "text-xs text-emerald-700 dark:text-emerald-400" : "text-xs text-destructive"}>{status.text}</p>}
      </div>
      {others.length > 0 && (
        <div className="flex items-center gap-2">
          <select
            aria-label={`Merge ${company.name} into`}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="h-8 max-w-56 rounded-md border bg-background px-2 text-sm"
          >
            <option value="">Merge into…</option>
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <Button type="button" size="sm" variant="outline" disabled={!target || pending} onClick={merge}>
            <Merge /> Merge
          </Button>
        </div>
      )}
    </li>
  );
}
