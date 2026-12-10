/**
 * Normalization for matching keys. Deliberately conservative: it removes formatting
 * noise but never decides that two different legal entities are the same company
 * ("Citadel" vs "Citadel Securities"). That merge is a user decision (CompanyAlias).
 */

const LEGAL_SUFFIXES = /\b(?:inc|incorporated|llc|l l c|ltd|limited|corp|corporation|co|company|plc|gmbh|lp|llp|ag|sa|bv|nv)\b\.?$/;

function baseNormalize(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // strip accents
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normalizeCompanyName(name: string): string {
  let n = baseNormalize(name).replace(/^the /, "");
  // Strip trailing legal suffixes repeatedly: "Foo Holdings Co Ltd" -> "foo holdings".
  for (let prev = ""; prev !== n; ) {
    prev = n;
    n = n.replace(LEGAL_SUFFIXES, "").replace(/\band$/, "").trim(); // "& Co." -> "and co" -> ""
  }
  return n;
}

const ROLE_NOISE = [
  /\b20\d\d\b/g, // years
  /\b(?:summer|fall|autumn|winter|spring|off cycle|offcycle)\b/g,
  /\b(?:req|requisition|job id|id)\s*[a-z]*\d[\w]*\b/g,
  /\b[a-z]*\d{4,}[a-z\d]*\b/g, // R12345, JR-0098765
  /\b(?:new york|nyc|chicago|london|san francisco|sf|seattle|remote|hybrid|onsite)\b/g,
];

/** "Software Engineer Intern, Summer 2027 (NYC) - R12345" -> "software engineer intern" */
export function normalizeRole(role: string | null | undefined): string {
  if (!role) return "";
  let n = baseNormalize(role)
    .replace(/\binternships?\b/g, "intern")
    .replace(/\binterns\b/g, "intern")
    .replace(/\bswe\b/g, "software engineer")
    .replace(/\bsde\b/g, "software development engineer")
    .replace(/\bsoftware engineering\b/g, "software engineer");
  for (const re of ROLE_NOISE) n = n.replace(re, " ");
  return n.replace(/\s+/g, " ").trim();
}

export const UNKNOWN_ROLE = "Unknown role";

/**
 * Looser key for spotting the same company written differently: "Riot Games" /
 * "Riotgames" / "RIOT GAMES", "AT&T" / "ATT", "Lockheed Martin" / "lockheedmartin".
 * Still never merges "Citadel" with "Citadel Securities".
 */
export function companyMatchKey(name: string): string {
  return normalizeCompanyName(name).replace(/\band\b/g, "").replace(/\s+/g, "");
}

const stem = (t: string) => t.replace(/(?:ing|s)$/, "");
const roleTokens = (normalized: string) => new Set(normalized.split(" ").filter(Boolean).map(stem));

/**
 * Do two normalized roles name the same job? True when one is a refinement of the other
 * ("software engineer intern" vs "software engineer intern full stack") or they share
 * almost all words. "data analyst intern" and "data engineer intern" stay distinct.
 */
export function sameRole(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const ta = roleTokens(a);
  const tb = roleTokens(b);
  const [small, large] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  const shared = [...small].filter((t) => large.has(t)).length;
  if (small.size >= 2 && shared === small.size) return true;
  return shared / new Set([...ta, ...tb]).size >= 0.75;
}
