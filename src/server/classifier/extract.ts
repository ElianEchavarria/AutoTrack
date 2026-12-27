import { isRecruitingPlatform, registrableDomain, type SenderKind } from "./senders";

/**
 * Best-effort company and role extraction from headers and the opening of the body.
 * Rules get the common ATS formats right; Phase 3's LLM handles the long tail.
 *
 * Company names are found as runs of Capitalized tokens next to a cue phrase
 * ("applying to <X>", "<X> has invited you"), then cut at the first generic word, so
 * "Goldman Sachs Superday Invitation" becomes "Goldman Sachs".
 */

/** Makes each word's first letter case-insensitive: "interview with" -> "[Ii]nterview\s+[Ww]ith". */
function cue(...phrases: string[]): string {
  const word = (w: string) => (/^[a-z]/i.test(w) ? `[${w[0]!.toUpperCase()}${w[0]!.toLowerCase()}]${w.slice(1)}` : w);
  return `(?:${phrases.map((p) => p.split(" ").map(word).join(String.raw`\s+`)).join("|")})`;
}

// One to six capitalized tokens on a single line: "Jane Street", "D. E. Shaw & Co.", "AT&T".
const NAME = String.raw`[A-Z0-9][\w&.'-]*(?:[ \t]+(?:&[ \t]+)?[A-Z0-9][\w&.'-]*){0,5}`;

/** A captured name is cut at the first of these tokens. */
const STOP_TOKENS = new Set([
  // generic subject words
  "we", "our", "you", "your", "thank", "thanks", "hi", "hello", "dear", "unfortunately", "following", "regarding",
  "online", "assessment", "assessments", "interview", "interviews", "application", "applications", "update", "updates",
  "next", "steps", "step", "action", "required", "reminder", "invitation", "invite", "invites", "invited", "congratulations",
  "important", "re", "fwd", "fw", "status", "confirmation", "confirmed", "received", "submitted", "request", "offer",
  "position", "role", "candidate", "team", "job", "jobs", "opportunity", "follow", "schedule", "scheduled", "coding",
  "challenge", "test", "is", "has", "have", "was", "will", "would", "superday", "phone", "screen", "final", "round",
  "onsite", "virtual", "technical", "for", "to", "with", "at", "from", "of", "on", "in", "about",
  // role / program words
  "intern", "interns", "internship", "internships", "engineer", "engineering", "developer", "analyst", "scientist",
  "researcher", "trader", "associate", "co-op", "software", "program", "programme", "summer", "fall", "winter", "spring",
  "university", "campus", "recruiting", "recruitment", "careers", "career", "talent", "hiring", "early",
  "fellow", "fellowship", "emerging", "frontend", "front-end", "backend", "back-end", "full", "stack", "full-stack",
  "fullstack", "skills", "digest", "weekly", "newsletter", "got", "events", "event", "nyc",
  // dates: "FastPrep Weekly Digest - Oct 12 - Oct 18"
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec", "january", "february", "march",
  "april", "may", "june", "july", "august", "september", "october", "november", "december",
]);

/** A name made only of these is not a company ("New application received" -> "New"). */
const GENERIC_SOLO = new Set(["new", "it", "please", "quick", "free", "want", "long", "hey", "one", "last", "just"]);

const ROLE_WORDS =
  /\b(?:intern(?:ship)?|engineer(?:ing)?|developer|analyst|scientist|researcher|trader|associate|co-?op|designer|manager|consultant|quant(?:itative)?|swe|sde|programmer|specialist|fellow(?:ship)?|program(?:me)?)\b/i;

const DISPLAY_NOISE =
  /\b(?:university|campus|early careers?|careers?|recruiting|recruitment|recruiter|talent(?: acquisition)?|hiring(?: team)?|hr|people(?: team)?|team|jobs|no-?reply|do[- ]not[- ]reply|notifications?|workday|greenhouse|lever|ashby|hackerrank|codesignal|codility|hirevue|smartrecruiters|icims|jobvite|linkedin|handshake|goodtime|calendly|talemetry|zengine|pinpoint|ukg|saashr|criteria(?: corp)?|formassembly|thanks|thank you)\b/gi;

const LEGAL_SUFFIX = /(?:[\s,]+&)?[\s,]+(?:inc|llc|l\.l\.c|ltd|limited|corp|corporation|co|plc|gmbh|lp|llp|ag|sa)\.?$/i;

/** Mailbox-style suffixes glued to a name: "T-Mobile-thanks", "Acme_careers". */
const GLUED_SUFFIX = /[-_](?:thanks|thankyou|no-?reply|careers|jobs|recruiting|talent|hr|notifications?)$/i;

export function cleanCompany(raw: string): string | null {
  const tokens = raw
    .replace(/['’]s\b.*$/, "")
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(GLUED_SUFFIX, ""));
  if (tokens[0]?.toLowerCase() === "the") tokens.shift();
  const kept: string[] = [];
  for (const token of tokens) {
    const bare = token.toLowerCase().replace(/[^\w&-]/g, "");
    if (!bare || STOP_TOKENS.has(bare) || /^\d{4}$/.test(bare)) break;
    kept.push(token);
    // "IMC. We'd like..." - sentence punctuation ends the name (initials like "D." don't).
    if (/[.!?,;:]$/.test(token) && bare.length > 2) break;
  }
  const name = kept.join(" ").replace(/[\s,.:;!|-]+$/, "").replace(LEGAL_SUFFIX, "").trim();
  if (name.length < 2 || name.length > 60 || /^\d+$/.test(name)) return null;
  if (name.split(/\s+/).every((t) => GENERIC_SOLO.has(t.toLowerCase()))) return null;
  return name;
}

interface NamePattern {
  re: RegExp;
  /** Reject captures that look like a job title ("- Frontend Engineering Intern"). */
  notRoleLike?: boolean;
}
const re = (s: string, opts: Omit<NamePattern, "re"> = {}): NamePattern => ({ re: new RegExp(s), ...opts });

/** "[RIOT GAMES] Thank you for applying" - a bracketed tag that leads the subject. */
const BRACKET_TAG = /^\[([A-Za-z0-9][\w&.' -]{1,40})\]/;

const SUBJECT_PATTERNS: NamePattern[] = [
  re(String.raw`${cue("applying", "applied", "application", "apply")}\s+(?:to|at|with)\s+(?:the\s+)?(${NAME})`),
  re(String.raw`${cue("sent to", "interest in", "next steps with", "next steps at")}\s+(${NAME})`),
  re(String.raw`${cue("interview", "assessment", "offer", "update", "opportunity", "position", "role", "internship", "career", "journey")}\s+(?:with|at|from)\s+(${NAME})`),
  re(String.raw`${cue("invitation")}\s+(?:to|for|from)\s+(${NAME})['’]s\b`),
  re(String.raw`^(${NAME})\s+${cue("invites you", "has invited you", "would like to invite you")}`),
  // "...Emerging Talent Intern (Spring) at the Metropolitan Transportation Authority"
  re(String.raw`\s[Aa]t\s+(?:the\s+)?(${NAME})\s*$`),
  re(String.raw`(?:\s-|\||:|@)\s*(${NAME})\s*$`, { notRoleLike: true }),
];

const BODY_PATTERNS: NamePattern[] = [
  re(String.raw`${cue("applying", "applied", "application")}\s+(?:to|at|with)\s+(${NAME})`),
  re(String.raw`${cue("sent to")}\s+(${NAME})`),
  re(String.raw`${cue("interest in")}\s+(?:joining\s+|working at\s+|working for\s+|a role at\s+|an internship at\s+|a career at\s+)?(${NAME})`),
  re(String.raw`\b(${NAME})\s+${cue("has invited you", "invites you", "would like to invite you")}`),
  re(String.raw`${cue("on behalf of", "join")}\s+(${NAME})`),
  re(String.raw`${cue("position", "role", "internship", "opportunity", "interview", "assessment", "team", "career")}\s+(?:at|with)\s+(${NAME})`),
];

/** Last resort for subjects that lead with the company: "Goldman Sachs Superday Invitation". */
const SUBJECT_LEAD = re(String.raw`^(${NAME})`);

/** Mail hosts and ATS subdomains that are not company names: "email.zenginehq.com". */
const GENERIC_SUBDOMAINS = new Set(["mail", "email", "e", "em", "news", "info", "notification", "notifications", "transactional", "careers", "jobs", "hr", "no-reply", "noreply", "us", "eu", "app", "www"]);

/** Platform senders sometimes encode the company in the host or mailbox: "lockheedmartin.vssend.com". */
function companyFromPlatformAddress(fromAddress: string, fromDomain: string): string | null {
  const local = fromAddress.split("@")[0]?.toLowerCase() ?? "";
  if (fromDomain.includes("myworkday") && local && !/reply|notification|workday|mail/.test(local)) {
    return titleCaseToken(local);
  }
  const labels = fromDomain.toLowerCase().split(".");
  const sub = labels.length > 2 ? labels[0]! : "";
  if (sub && !GENERIC_SUBDOMAINS.has(sub) && !/\d/.test(sub) && sub.length >= 3) return titleCaseToken(sub);
  return null;
}

/** "tmobile" -> "Tmobile", "wexinc" -> "WEX", "att" -> "ATT". Company matching ignores case and spacing. */
function titleCaseToken(raw: string): string {
  let t = raw.replace(/[._-]+/g, " ").trim();
  const glued = /^([a-z]{2,})(?:inc|corp|llc)$/.exec(t);
  if (glued) t = glued[1]!;
  return t.length <= 4 ? t.toUpperCase() : t.replace(/\b\w/g, (c) => c.toUpperCase());
}

type Accept = (name: string) => boolean;

function firstMatch(patterns: NamePattern[], text: string, accept: Accept): string | null {
  for (const { re: pattern, notRoleLike } of patterns) {
    const m = pattern.exec(text);
    if (!m?.[1] || (notRoleLike && ROLE_WORDS.test(m[1]))) continue;
    const cleaned = cleanCompany(m[1]);
    if (cleaned && accept(cleaned)) return cleaned;
  }
  return null;
}

/** All-caps tags read better title-cased: "RIOT GAMES" -> "Riot Games"; "IMC" stays. */
function prettyCase(s: string): string {
  return /[a-z]/.test(s) || s.length <= 4 ? s : s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Remove text that looks like a name but isn't one: requisition ids ("R-122670",
 * "REQ380886") and a leading greeting ("Elian, we have received your application").
 */
export function scrubSubject(subject: string): string {
  return subject
    .replace(/\b(?:R|REQ|JR|JOB|ID)[-#:\s]?\d{4,}\b/gi, " ")
    .replace(/^[A-Z][a-z]+,\s+(?=[a-z])/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** "Citadel Recruiting" -> "Citadel", "Jane at Stripe" -> "Stripe", "Greenhouse" -> null. */
export function companyFromDisplayName(name: string | null): string | null {
  if (!name) return null;
  // Some form tools put an address in the display name: "hello@breakthroughtech.org".
  const address = /[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/.exec(name);
  if (address) {
    const label = registrableDomain(address[1]!).split(".")[0] ?? "";
    return label.length >= 2 ? titleCaseToken(label) : null;
  }
  const at = /\s(?:at|from|@|via)\s+(.+)$/i.exec(name);
  const base = at?.[1] && !DISPLAY_NOISE.test(at[1]) ? at[1] : name.replace(/\s(?:via)\s+.+$/i, "");
  DISPLAY_NOISE.lastIndex = 0;
  // Keep inner hyphens ("T-Mobile"); drop separators and hyphens left dangling by removed noise ("T-Mobile-thanks").
  const stripped = base
    .replace(DISPLAY_NOISE, " ")
    .replace(/[|•·,()]+/g, " ")
    .replace(/(?:^|\s)-+|-+(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stripped ? cleanCompany(stripped) : null;
}

function looksLikeTeamMailbox(name: string | null): boolean {
  if (!name) return false;
  const hit = DISPLAY_NOISE.test(name);
  DISPLAY_NOISE.lastIndex = 0;
  return hit;
}

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

/** First-name tokens of the mailbox owner, so a "Hi Elian" can never become a company. */
function selfNameFilter(selfNames: readonly string[] | undefined): Accept {
  const own = new Set((selfNames ?? []).flatMap((n) => n.toLowerCase().split(/\s+/)).filter((t) => t.length >= 2));
  return (name) => !name.toLowerCase().split(/\s+/).some((t) => own.has(t));
}

export interface CompanyExtraction {
  company: string | null;
  /** Set only when the sender is the employer itself, e.g. "janestreet.com". */
  companyDomain: string | null;
}

export function extractCompany(input: {
  fromName: string | null;
  fromAddress: string;
  fromDomain: string;
  senderKind: SenderKind;
  subject: string;
  body: string;
  selfNames?: readonly string[];
}): CompanyExtraction {
  const employerDomain = input.senderKind === "other" ? registrableDomain(input.fromDomain) : null;
  const result = (company: string | null): CompanyExtraction => ({ company, companyDomain: employerDomain });
  const accept = selfNameFilter(input.selfNames);
  const subject = scrubSubject(input.subject);

  // 1. An explicit mention next to a cue phrase, or a "[COMPANY]" tag.
  const tag = BRACKET_TAG.exec(subject)?.[1];
  const tagged = tag && !ROLE_WORDS.test(tag) ? cleanCompany(prettyCase(tag)) : null;
  const mentioned =
    (tagged && accept(tagged) ? tagged : null) ??
    firstMatch(SUBJECT_PATTERNS, subject, accept) ??
    firstMatch(BODY_PATTERNS, input.body.slice(0, 1500), accept);
  if (mentioned) return result(mentioned);

  // 2. Platforms send "as" the company: display name, Workday's <company>@myworkday.com,
  //    or a per-company subdomain.
  if (isRecruitingPlatform(input.senderKind)) {
    const display = companyFromDisplayName(input.fromName);
    if (display && accept(display)) return result(display);
    const fromAddress = companyFromPlatformAddress(input.fromAddress, input.fromDomain);
    if (fromAddress) return result(fromAddress);
  }

  // 3. A subject that leads with the company name.
  const lead = firstMatch([SUBJECT_LEAD], subject.replace(BRACKET_TAG, "").trim(), accept);
  if (lead) return result(lead);

  // 4. The employer's own domain. Display names there are usually a person, so trust
  //    them only when they look like a team mailbox ("Citadel Recruiting").
  if (employerDomain) {
    const team = looksLikeTeamMailbox(input.fromName) ? companyFromDisplayName(input.fromName) : null;
    const display = team && accept(team) ? team : null;
    const label = employerDomain.split(".")[0] ?? "";
    return result(display ?? (label ? titleCase(label) : null));
  }

  return result(null);
}

const ROLE_PATTERNS: RegExp[] = [
  /\b(?:for|to) the ([^.\n,;:]{3,80}?) (?:position|role|opening|opportunity|internship|program)\b/i,
  /\b(?:position|role) of ([^.\n,;:]{3,80}?)(?=[.,;\n]| at\b| with\b)/i,
  /\bapplication for (?:the )?([^.\n,;:]{3,80}?)(?=[.,;\n!]| at\b| with\b| and\b| which\b| position\b| role\b|$)/i,
  /\bapplying (?:for|to) (?:the |our )?([^.\n,;:]{3,80}?)(?=[.,;\n!]| at\b| with\b| and\b| which\b| position\b| role\b|$)/i,
  /\binterview for (?:the )?([^.\n,;:]{3,80}?)(?=[.,;\n!]| at\b| with\b| and\b| which\b| position\b| role\b|$)/i,
  // "...to join Jane Street as a Software Engineer Intern this summer"
  /\bjoin [^.\n]{2,40}? as (?:an? |our )?([^.\n,;:]{3,80}?)(?=[.,;\n!]| this\b| for\b| at\b| on\b| starting\b|$)/i,
];

/**
 * A subject that is exactly "Your application for <role> at <company>". With both ends pinned
 * down, the role may contain commas and "and", which the patterns above have to stop at.
 */
const SUBJECT_ROLE = /^(?:re:\s*|fwd?:\s*)*(?:your |thank you for your )?application (?:for|to) (?:the )?(.{3,90}?) (?:position |role )?at [^,;:]{2,60}$/i;

/** A "role" that says nothing: better to keep looking (or leave it unknown) than to split cards on it. */
const GENERIC_ROLE = /^(?:(?:an?|the|our)\s+)?(?:intern(?:ship)?s?|position|role|job|opening|program(?:me)?)$/i;
/** "...Residency job was submitted successfully", "...Intern application has been received". */
const TRAILING_CLAUSE = /\s+(?:(?:job|application|role|position)\s+)?(?:was|has been|is|were)\s+(?:successfully\s+)?(?:submitted|received|sent)\b.*$/i;
/** A segment that is only an id or a bare year: "303922", "R-122670", "2027". */
const ID_SEGMENT = /^(?:[A-Z]{1,4}-?)?\d{4,}$/i;

function cleanRole(raw: string): string | null {
  let role = raw
    .replace(/\b(?:req(?:uisition)?|job)\s*(?:id|#)?[:\s#]*[\w-]*\d[\w-]*/gi, "")
    .replace(TRAILING_CLAUSE, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:a|an|the|our)\s+/i, "")
    .replace(/^[\w&.]+['’]s\s+(?=\S)/, "") // "DoorDash's Software Engineer"
    .replace(/\s+at\s+(?:the\s+)?[A-Z][^-–|]*$/, "") // "... Intern at Datadog"
    .replace(/\s+(?:job|opening|position|role)$/i, ""); // "Software Engineering Intern job"

  // "New York Times - Frontend Engineering Intern", "303922 - 2027 SWE Intern", "Remote - Full-Stack Intern":
  // drop id segments, and start at the first segment that names a role.
  let segments = role.split(/\s+[-–|]\s+/).map((s) => s.trim()).filter((s) => s && !ID_SEGMENT.test(s));
  const first = segments.findIndex((s) => ROLE_WORDS.test(s));
  if (first > 0) segments = segments.slice(first);
  role = segments.join(" - ").replace(/[\s,.:;!|#-]+$/, "").trim();

  if (role.length < 3 || role.length > 80 || GENERIC_ROLE.test(role)) return null;
  return ROLE_WORDS.test(role) ? role : null;
}

export function extractRole(rawSubject: string, body: string): string | null {
  const subject = scrubSubject(rawSubject);
  const noParens = (s: string) => s.replace(/\s*\([^)\n]*\)/g, ""); // "(Summer 2027)", "(R-12345)"
  const pinned = SUBJECT_ROLE.exec(noParens(subject).trim());
  const subjectRole = pinned?.[1] ? cleanRole(pinned[1]) : null;
  if (subjectRole) return subjectRole;
  for (const text of [noParens(subject), noParens(body.slice(0, 2000))]) {
    for (const pattern of ROLE_PATTERNS) {
      const m = pattern.exec(text);
      const role = m?.[1] ? cleanRole(m[1]) : null;
      if (role) return role;
    }
  }
  // ATS subjects are often segments: "Citadel - Software Engineering Intern - Application received"
  for (const segment of noParens(subject).split(/\s+[-|–:]\s+/)) {
    const role = cleanRole(segment);
    if (role && !/\b(?:application|thank|interview|assessment|update|received|invitation)\b/i.test(role)) return role;
  }
  return null;
}
