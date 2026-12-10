import type { GmailMessage, GmailMessagePart, ParsedEmail } from "./types";

export function getHeader(part: GmailMessagePart | undefined, name: string): string | undefined {
  const lower = name.toLowerCase();
  return part?.headers?.find((h) => h.name.toLowerCase() === lower)?.value;
}

/** Parses `"Jane Doe" <jane@x.com>`, `Jane <jane@x.com>`, or a bare address. */
export function parseFromHeader(value: string | undefined): ParsedEmail["from"] {
  const raw = (value ?? "").trim();
  const angle = raw.match(/^(.*?)<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/);
  const address = (angle?.[2] ?? raw.match(/[^\s<>"]+@[^\s<>"]+/)?.[0] ?? "").toLowerCase();
  const name = angle?.[1]?.trim().replace(/^"(.*)"$/, "$1").trim() || null;
  const domain = address.includes("@") ? address.slice(address.lastIndexOf("@") + 1) : "";
  return { name, address, domain };
}

function decodeBase64Url(data: string): string {
  return Buffer.from(data, "base64url").toString("utf8");
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === "#") {
      const n = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

/** Good-enough HTML -> text for classification. Not a sanitizer; output is never rendered. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6]|table|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function collectParts(part: GmailMessagePart | undefined, out: GmailMessagePart[] = []): GmailMessagePart[] {
  if (!part) return out;
  if (part.parts?.length) part.parts.forEach((p) => collectParts(p, out));
  else out.push(part);
  return out;
}

/** Prefer text/plain; fall back to converted text/html. Attachments are skipped. */
export function extractBodyText(payload: GmailMessagePart | undefined): string {
  const leaves = collectParts(payload).filter((p) => !p.filename && p.body?.data);
  const plain = leaves.filter((p) => p.mimeType === "text/plain");
  if (plain.length) return plain.map((p) => decodeBase64Url(p.body!.data!)).join("\n").trim();
  const html = leaves.filter((p) => p.mimeType === "text/html");
  if (html.length) return htmlToText(html.map((p) => decodeBase64Url(p.body!.data!)).join("\n"));
  return "";
}

export function parseGmailMessage(msg: GmailMessage): ParsedEmail {
  const dateHeader = getHeader(msg.payload, "Date");
  const receivedMs = msg.internalDate ? Number(msg.internalDate) : dateHeader ? Date.parse(dateHeader) : NaN;
  return {
    gmailMessageId: msg.id,
    gmailThreadId: msg.threadId,
    from: parseFromHeader(getHeader(msg.payload, "From")),
    subject: (getHeader(msg.payload, "Subject") ?? "").trim(),
    receivedAt: new Date(Number.isFinite(receivedMs) ? receivedMs : Date.now()),
    text: extractBodyText(msg.payload),
    hasListUnsubscribe: Boolean(getHeader(msg.payload, "List-Unsubscribe")),
  };
}
