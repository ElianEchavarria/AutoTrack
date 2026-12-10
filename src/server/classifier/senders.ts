/**
 * Sender reputation lists. A sender signal alone never decides a label: it raises
 * confidence in a status pattern, or flags an email as "probably recruiting" so it
 * goes to review instead of being dropped.
 */

/** Applicant tracking systems: send confirmations, rejections, interview scheduling. */
export const ATS_DOMAINS = [
  "greenhouse.io",
  "greenhouse-mail.io",
  "lever.co",
  "myworkday.com",
  "myworkdayjobs.com",
  "workday.com",
  "ashbyhq.com",
  "smartrecruiters.com",
  "icims.com",
  "jobvite.com",
  "taleo.net",
  "successfactors.com",
  "successfactors.eu",
  "eightfold.ai",
  "avature.net",
  "workablemail.com",
  "workable.com",
  "breezy.hr",
  "recruitee.com",
  "jazzhr.com",
  "bamboohr.com",
  "phenompeople.com",
  "oraclecloud.com",
  "talemetryservice.com",
  "saashr.com", // UKG Ready
  "ultipro.com",
  "zenginehq.com",
  "pinpoint.email",
  "pinpointhq.com",
  "vssend.com",
  "formassembly.com",
  "paradox.ai",
  "dayforcehcm.com",
  "adp.com",
] as const;

/** Online assessment platforms. */
export const ASSESSMENT_DOMAINS = [
  "hackerrank.com",
  "hackerrankforwork.com",
  "codesignal.com",
  "codility.com",
  "coderbyte.com",
  "hirevue.com",
  "testgorilla.com",
  "mettl.com",
  "imocha.io",
  "pymetrics.ai",
  "harver.com",
  "byteboard.dev",
  "criteriacorp.com",
] as const;

/** Interview scheduling / interview-as-a-service. */
export const SCHEDULING_DOMAINS = ["calendly.com", "goodtime.io", "modernloop.io", "karat.io", "karat.com", "gem.com"] as const;

/**
 * Job boards: send both real confirmations ("Your application was sent to X") and
 * marketing (job alerts), so they get no boost. Patterns decide.
 */
export const JOB_BOARD_DOMAINS = [
  "linkedin.com",
  "indeed.com",
  "indeedemail.com",
  "glassdoor.com",
  "ziprecruiter.com",
  "joinhandshake.com",
  "handshake.com",
  "wellfound.com",
  "simplify.jobs",
] as const;

export const FREE_MAIL_DOMAINS = [
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
] as const;

export type SenderKind = "ats" | "assessment" | "scheduling" | "job_board" | "free_mail" | "other";

export function domainMatches(domain: string, list: readonly string[]): boolean {
  const d = domain.toLowerCase();
  return list.some((entry) => d === entry || d.endsWith(`.${entry}`));
}

export function senderKind(domain: string): SenderKind {
  if (domainMatches(domain, ATS_DOMAINS)) return "ats";
  if (domainMatches(domain, ASSESSMENT_DOMAINS)) return "assessment";
  if (domainMatches(domain, SCHEDULING_DOMAINS)) return "scheduling";
  if (domainMatches(domain, JOB_BOARD_DOMAINS)) return "job_board";
  if (domainMatches(domain, FREE_MAIL_DOMAINS)) return "free_mail";
  return "other";
}

/** Platform senders that recruit on behalf of a company. */
export function isRecruitingPlatform(kind: SenderKind): boolean {
  return kind === "ats" || kind === "assessment" || kind === "scheduling";
}

const MULTI_PART_SUFFIXES = new Set(["co.uk", "com.au", "co.in", "co.jp", "com.sg", "com.hk", "co.nz", "com.br"]);

/** "careers.mail.janestreet.com" -> "janestreet.com". Heuristic, no public-suffix list. */
export function registrableDomain(domain: string): string {
  const parts = domain.toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const lastTwo = parts.slice(-2).join(".");
  return MULTI_PART_SUFFIXES.has(lastTwo) ? parts.slice(-3).join(".") : lastTwo;
}
