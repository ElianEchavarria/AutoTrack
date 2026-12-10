/** Body text is cut to this many characters before matching (and, in Phase 3, before the LLM). */
export const MAX_BODY_CHARS = 6000;

const REPLY_MARKERS = [
  /^\s*on\b.{5,200}\bwrote:\s*$/im,
  /^\s*-{2,}\s*original message\s*-{2,}/im,
  /^\s*from:\s.+\n\s*(?:sent|date):\s/im,
  /^\s*-{2,}\s*forwarded message\s*-{2,}/im,
];

/**
 * Keep only the newest message in a thread. Recruiters reply inline, and the quoted
 * history ("Thank you for applying!" from three weeks ago) must not vote on today's label.
 */
export function stripQuotedReplies(text: string): string {
  let cut = text.length;
  for (const marker of REPLY_MARKERS) {
    const m = marker.exec(text);
    if (m && m.index < cut && m.index > 0) cut = m.index;
  }
  return text
    .slice(0, cut)
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n");
}

export function normalizePunctuation(s: string): string {
  return s.replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-");
}

/** Body as used by the classifier: newest message only, normalized punctuation, bounded length. */
export function prepareBody(text: string): string {
  return normalizePunctuation(stripQuotedReplies(text))
    .replace(/[ \t ]+/g, " ")
    .trim()
    .slice(0, MAX_BODY_CHARS);
}
