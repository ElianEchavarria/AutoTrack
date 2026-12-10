import { senderKind } from "@/server/classifier/senders";
import { normalizePunctuation, stripQuotedReplies } from "@/server/classifier/text";

/**
 * What the LLM is allowed to see: the minimum needed to classify one email.
 *
 * - Quoted replies, signatures and footers are cut (they hold history and boilerplate).
 * - Links, email addresses, phone numbers and long numeric ids are replaced by tags.
 * - The mailbox owner's name becomes "[candidate]".
 * - The sender's mailbox name is kept only for platform senders, where it is a company
 *   mailbox ("att@myworkday.com"); at an employer domain it is often a person's name.
 * - The body is capped: the status, company and role are almost always near the top.
 */
export interface LlmEmailInput {
  sender: string;
  subject: string;
  /** ISO date, so "next Friday" can be resolved. */
  receivedAt: string;
  body: string;
}

export const MAX_LLM_BODY_CHARS = 2000;

const FOOTER_MARKERS = [
  /^--\s*$/m,
  /\bunsubscribe\b/i,
  /\bprivacy (?:policy|notice|statement)\b/i,
  /\byou(?:'re| are) receiving this\b/i,
  /\bthis (?:e-?mail|message) was sent to\b/i,
  /\bmanage (?:your )?(?:email )?preferences\b/i,
  /©|\(c\) \d{4}/i,
];

function cutFooter(text: string): string {
  let cut = text.length;
  for (const marker of FOOTER_MARKERS) {
    const m = marker.exec(text);
    // Ignore markers in the first few lines: some emails open with a "view in browser" bar.
    if (m && m.index > 200 && m.index < cut) cut = m.index;
  }
  return text.slice(0, cut);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function redact(text: string, selfNames: readonly string[] = []): string {
  let out = text
    .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, "[link]")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]")
    .replace(/(?<![\w-])(?:\+?\d{1,2}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, "[phone]")
    .replace(/\b\d{6,}\b/g, "[number]");
  const tokens = selfNames.flatMap((n) => n.split(/\s+/)).filter((t) => t.length >= 3);
  for (const token of new Set(tokens)) {
    out = out.replace(new RegExp(`\\b${escapeRegExp(token)}\\b`, "gi"), "[candidate]");
  }
  return out;
}

export function prepareForLlm(
  email: { from: { name: string | null; address: string; domain: string }; subject: string; text: string; receivedAt: Date },
  selfNames: readonly string[] = [],
): LlmEmailInput {
  const platform = senderKind(email.from.domain) !== "other" && senderKind(email.from.domain) !== "free_mail";
  const mailbox = platform ? email.from.address : `…@${email.from.domain}`;
  const display = email.from.name ? redact(email.from.name, selfNames) : null;

  const body = cutFooter(normalizePunctuation(stripQuotedReplies(email.text)))
    .replace(/[ \t ]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();

  return {
    sender: display ? `${display} <${mailbox}>` : mailbox,
    subject: redact(normalizePunctuation(email.subject), selfNames).slice(0, 300),
    receivedAt: email.receivedAt.toISOString(),
    body: redact(body, selfNames).slice(0, MAX_LLM_BODY_CHARS),
  };
}
