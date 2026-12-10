import type { Label } from "./types";

/**
 * Weighted phrase patterns, matched against lower-cased text.
 *
 *  STRONG (3): on its own, decides the label ("regret to inform").
 *  MEDIUM (2): suggestive, appears in several kinds of email ("thank you for applying").
 *  WEAK   (1): only meaningful alongside other evidence ("unfortunately").
 *
 * Patterns are deliberately phrase-level, not single keywords: "offer" alone also
 * appears in "we'd like to offer you an interview" and in every promotional email.
 */
export const STRONG = 3;
export const MEDIUM = 2;
export const WEAK = 1;

export interface Pattern {
  id: string;
  re: RegExp;
  weight: number;
  /** Only match in the subject line. */
  subjectOnly?: boolean;
}

export type RecruitingLabel = Exclude<Label, "NOT_RECRUITING">;

export const PATTERNS: Record<RecruitingLabel, Pattern[]> = {
  OFFER: [
    {
      id: "offer.pleased_to_offer",
      re: /\b(?:pleased|delighted|excited|happy|thrilled) to (?:extend|offer you)\b(?![^.]{0,40}\b(?:interview|opportunity to (?:interview|meet|speak|complete|take)|assessment|chance to|invitation)\b)/,
      weight: STRONG,
    },
    { id: "offer.offer_letter", re: /\boffer letter\b/, weight: STRONG },
    { id: "offer.extend_offer", re: /\bextend(?:ing)? (?:you )?an? (?:formal |official |written |verbal |internship |full[- ]time )?offer\b/, weight: STRONG },
    { id: "offer.offer_of", re: /\boffer of (?:employment|internship)\b/, weight: STRONG },
    { id: "offer.accept_by", re: /\b(?:accept|sign) (?:the|your|this) offer\b/, weight: MEDIUM },
    { id: "offer.congratulations", re: /\bcongratulations\b/, weight: WEAK },
  ],
  REJECTION: [
    { id: "rej.not_moving_forward", re: /(?:\bnot|n't|\bunable to|\bdecided not to)\s+(?:be\s+)?(?:moving|move|proceed(?:ing)?|progress(?:ing)?)\s+(?:forward|further|ahead)\b/, weight: STRONG },
    { id: "rej.other_candidates", re: /\b(?:move|moving|proceed|proceeding|go|going|pursue|pursuing)\b[^.]{0,60}\bother (?:candidates|applicants)\b/, weight: STRONG },
    { id: "rej.regret", re: /\bregret to (?:inform|let you know|share)\b/, weight: STRONG },
    { id: "rej.not_selected", re: /\b(?:not been|were not|was not|weren't|wasn't|have not been|has not been) (?:selected|chosen)\b/, weight: STRONG },
    { id: "rej.position_filled", re: /\bposition has (?:now )?been filled\b/, weight: STRONG },
    { id: "rej.unable_to_offer", re: /\b(?:unable|not able) to offer you\b/, weight: STRONG },
    { id: "rej.no_longer_considered", re: /\bno longer (?:being )?consider(?:ed|ing)\b/, weight: STRONG },
    { id: "rej.not_a_fit", re: /\b(?:will not|won't|cannot|can't) be (?:moving|advancing|continuing) (?:your|with your) (?:application|candidacy)\b/, weight: STRONG },
    { id: "rej.unfortunately", re: /\bunfortunately\b/, weight: WEAK },
    { id: "rej.careful_consideration", re: /\bafter (?:careful|thoughtful) (?:consideration|review)\b/, weight: WEAK },
    { id: "rej.keep_on_file", re: /\b(?:keep|retain) your (?:resume|application|information) on file\b/, weight: MEDIUM },
  ],
  INTERVIEW: [
    {
      id: "int.invite",
      re: /\binvit(?:e|ing) you (?:to|for) (?:an? |the |our |your )?(?:[\w-]+ ){0,3}(?:interview|superday|super day|onsite|on-site|final round|phone screen|technical screen)/,
      weight: STRONG,
    },
    {
      id: "int.schedule",
      re: /\b(?:schedule|scheduling|book|set up|arrange)\s+(?:an?|your|the|a time for (?:an?|your)?)\s*(?:[\w-]+\s){0,3}(?:interview|phone screen|technical screen|superday)/,
      weight: STRONG,
    },
    { id: "int.availability", re: /\bavailability (?:for|to) (?:an? |the |your )?(?:[\w-]+\s){0,3}(?:interview|phone screen|call|chat|conversation)\b/, weight: STRONG },
    { id: "int.superday", re: /\bsuper ?day\b/, weight: STRONG },
    { id: "int.subject", re: /\binterview (?:invitation|invite|request|confirmation|confirmed|scheduled|details|availability)\b/, weight: STRONG },
    { id: "int.is_scheduled", re: /\byour (?:\w+ )?interview (?:is|has been) (?:scheduled|confirmed|booked)\b/, weight: STRONG },
    { id: "int.next_round", re: /\b(?:next|final) (?:round|stage|step)s? (?:of|in) (?:the |our )?(?:interview|recruiting|hiring) process\b/, weight: MEDIUM },
    { id: "int.phone_screen", re: /\bphone screen\b/, weight: MEDIUM },
    { id: "int.word", re: /\binterview(?:s|ing)?\b/, weight: WEAK },
  ],
  OA_INVITE: [
    { id: "oa.online_assessment", re: /\bonline assessment\b/, weight: STRONG },
    {
      id: "oa.coding_challenge",
      re: /\b(?:coding|technical|programming|hackerrank|codesignal|codility|online|data) (?:challenge|assessment|test|exercise|evaluation)\b/,
      weight: STRONG,
    },
    { id: "oa.take_home", re: /\btake[- ]home (?:assignment|assessment|challenge|exercise|project|test)\b/, weight: STRONG },
    { id: "oa.assessment_invite", re: /\bassessment (?:invitation|invite|link|request)\b|\binvit\w* (?:you )?to (?:complete|take) (?:an?|the|our|this)\b[^.]{0,40}\b(?:assessment|challenge|test)\b/, weight: STRONG },
    { id: "oa.complete_assessment", re: /\b(?:complete|take|start|begin) (?:the|this|your|an?|our) (?:[\w-]+ ){0,3}(?:assessment|challenge|test)\b/, weight: MEDIUM },
    { id: "oa.video_interview", re: /\bhirevue\b|\b(?:recorded|on-demand|one-way|asynchronous) video interview\b/, weight: MEDIUM },
  ],
  APPLIED: [
    { id: "app.received", re: /\b(?:we(?:'ve| have)|has been|have) (?:successfully )?received your application\b|\byour application (?:has been|was|is) (?:successfully )?(?:received|submitted)\b/, weight: STRONG },
    { id: "app.confirmation", re: /\bapplication (?:confirmation|received|submitted|acknowledg(?:e)?ment)\b/, weight: STRONG },
    { id: "app.sent_to", re: /\byour application was sent to\b/, weight: STRONG },
    { id: "app.thank_you", re: /\bthank(?:s| you) for (?:your )?(?:applying|application|submitting your application)\b/, weight: MEDIUM },
    { id: "app.under_review", re: /\b(?:application|candidacy|profile) is (?:currently )?(?:being reviewed|under (?:review|consideration))\b|\breview (?:your|all) (?:application|qualifications)\b/, weight: MEDIUM },
    { id: "app.interest", re: /\bthank(?:s| you) for (?:your )?interest in\b/, weight: WEAK },
  ],
};

/** Evidence that an email is *about* jobs but is not about *your* application. */
export const NEGATIVE_PATTERNS: Pattern[] = [
  { id: "neg.job_alert", re: /\b(?:job alerts?|jobs? (?:you may be interested in|for you|recommended for you|matching your)|new jobs? (?:matching|for|in)|recommended jobs|top job picks|is hiring)\b/, weight: STRONG },
  { id: "neg.talent_community", re: /\bjoin(?:ed)? our talent (?:community|network|pool)\b/, weight: MEDIUM },
  { id: "neg.events", re: /\b(?:career fair|info(?:rmation)? session|webinar|newsletter|virtual event|register now|workshops?)\b/, weight: MEDIUM },
  { id: "neg.digest", re: /\b(?:digest|newsletter|weekly (?:roundup|recap)|this week in)\b/, weight: STRONG, subjectOnly: true },
  { id: "neg.profile_viewed", re: /\b(?:viewed your profile|profile views|appeared in \d+ searches)\b/, weight: STRONG },
];

/** Labels in decision order when several have strong evidence. */
export const PRECEDENCE: RecruitingLabel[] = ["OFFER", "REJECTION", "INTERVIEW", "OA_INVITE", "APPLIED"];
