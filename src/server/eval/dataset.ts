import type { Label } from "@/server/classifier/types";
import { ALL_LABELS } from "./metrics";

/**
 * Labeled eval set, in two files so labeling happens in a spreadsheet:
 *
 *   emails.jsonl  one email per line (content, written by `npm run eval:export`)
 *   labels.csv    id,received,from,subject,suggestion,label,company,role
 *                 You fill in `label` (and optionally company/role). Blank labels are skipped.
 *
 * Both live in eval/data/private/, which is gitignored: they contain real email text.
 */
export interface EvalEmail {
  id: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
  hasListUnsubscribe?: boolean;
}

export interface LabeledExample extends EvalEmail {
  label: Label;
  company: string | null;
  role: string | null;
}

export const LABEL_COLUMNS = ["id", "received", "from", "subject", "suggestion", "label", "company", "role"] as const;

/** Accept the friendly spellings people type in a spreadsheet. */
const LABEL_ALIASES: Record<string, Label> = {
  applied: "APPLIED",
  application: "APPLIED",
  oa: "OA_INVITE",
  oa_invite: "OA_INVITE",
  assessment: "OA_INVITE",
  interview: "INTERVIEW",
  rejection: "REJECTION",
  rejected: "REJECTION",
  reject: "REJECTION",
  offer: "OFFER",
  not_recruiting: "NOT_RECRUITING",
  not: "NOT_RECRUITING",
  none: "NOT_RECRUITING",
  other: "NOT_RECRUITING",
};

export function parseLabel(raw: string): Label | null {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!key) return null;
  const upper = key.toUpperCase() as Label;
  return ALL_LABELS.includes(upper) ? upper : (LABEL_ALIASES[key] ?? null);
}

/** RFC 4180-ish: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim()));
}

export function toCsv(rows: readonly (readonly string[])[]): string {
  const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return `${rows.map((r) => r.map(cell).join(",")).join("\n")}\n`;
}

export function parseJsonl(text: string): EvalEmail[] {
  return text
    .split("\n")
    .filter((l) => l.trim())
    .map((line, i) => {
      const e = JSON.parse(line) as Partial<EvalEmail>;
      if (!e.id || typeof e.from !== "string" || typeof e.subject !== "string" || typeof e.body !== "string" || !e.receivedAt) {
        throw new Error(`emails.jsonl line ${i + 1}: needs id, from, subject, body, receivedAt`);
      }
      return e as EvalEmail;
    });
}

export interface JoinResult {
  examples: LabeledExample[];
  unlabeled: number;
  problems: string[];
}

/** Join emails with the labels sheet by id; collect every problem instead of failing on the first. */
export function joinLabels(emails: readonly EvalEmail[], labelsCsv: string): JoinResult {
  const [header, ...rows] = parseCsv(labelsCsv);
  if (!header) return { examples: [], unlabeled: 0, problems: ["labels.csv is empty"] };
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const [idCol, labelCol, companyCol, roleCol] = [col("id"), col("label"), col("company"), col("role")];
  if (idCol < 0 || labelCol < 0) return { examples: [], unlabeled: 0, problems: ["labels.csv needs `id` and `label` columns"] };

  const byId = new Map(emails.map((e) => [e.id, e]));
  const examples: LabeledExample[] = [];
  const problems: string[] = [];
  let unlabeled = 0;
  rows.forEach((r, i) => {
    const line = i + 2;
    const id = r[idCol]?.trim() ?? "";
    const rawLabel = r[labelCol] ?? "";
    if (!rawLabel.trim()) {
      unlabeled++;
      return;
    }
    const label = parseLabel(rawLabel);
    const email = byId.get(id);
    if (!label) problems.push(`labels.csv line ${line}: unknown label "${rawLabel}" (use ${ALL_LABELS.join(", ")})`);
    else if (!email) problems.push(`labels.csv line ${line}: no email with id ${id} in emails.jsonl`);
    else {
      const company = companyCol >= 0 ? r[companyCol]?.trim() || null : null;
      const role = roleCol >= 0 ? r[roleCol]?.trim() || null : null;
      examples.push({ ...email, label, company, role });
    }
  });
  return { examples, unlabeled, problems };
}
