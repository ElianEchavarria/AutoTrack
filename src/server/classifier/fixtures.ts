import type { Label } from "./types";

/**
 * Hand-written, synthetic recruiting emails covering each label and the known traps.
 * Used by unit tests and by `npm run demo:seed` (so the board can be explored without
 * real recruiting mail). These are regression cases, NOT an accuracy benchmark: the
 * Phase 3 eval runs on a separate, real (anonymized) labeled set.
 */
export interface LabeledEmail {
  id: string;
  from: string;
  subject: string;
  body: string;
  receivedAt: string;
  hasListUnsubscribe?: boolean;
  expected: {
    label: Label;
    /** Whether confidence should clear the auto-apply threshold. */
    autoApply: boolean;
    company?: string;
    role?: string;
    deadline?: string;
  };
}

export const FIXTURES: LabeledEmail[] = [
  // ---------------- APPLIED ----------------
  {
    id: "applied-greenhouse-citadel",
    from: '"Citadel Securities" <no-reply@us.greenhouse-mail.io>',
    subject: "Thank you for applying to Citadel Securities",
    body: "Hi Alex,\n\nThank you for your application for the Software Engineering Intern (Summer 2027) position. We have received your application and our team will review your qualifications.\n\nBest,\nCitadel Securities Campus Recruiting",
    receivedAt: "2026-09-10T14:02:00Z",
    expected: { label: "APPLIED", autoApply: true, company: "Citadel Securities", role: "Software Engineering Intern" },
  },
  {
    id: "applied-lever-stripe",
    from: "Stripe <no-reply@hire.lever.co>",
    subject: "Your application to Stripe",
    body: "Thanks for applying to Stripe! We've received your application for Software Engineer, Intern and will be in touch if there's a fit.",
    receivedAt: "2026-09-12T18:30:00Z",
    expected: { label: "APPLIED", autoApply: true, company: "Stripe", role: "Software Engineer" },
  },
  {
    id: "applied-workday-bloomberg",
    from: "Workday <bloomberg@myworkday.com>",
    subject: "Thank you for applying!",
    body: "Thank you for your interest. We have received your application for 2027 Software Engineer Intern and will review it shortly.",
    receivedAt: "2026-09-15T12:00:00Z",
    expected: { label: "APPLIED", autoApply: true, company: "Bloomberg", role: "2027 Software Engineer Intern" },
  },
  {
    id: "applied-linkedin-jane-street",
    from: "LinkedIn <jobs-noreply@linkedin.com>",
    subject: "Alex, your application was sent to Jane Street",
    body: "Your application was sent to Jane Street.\nQuantitative Trader Intern\nJane Street · New York, NY\nApplied on September 18",
    receivedAt: "2026-09-18T16:45:00Z",
    expected: { label: "APPLIED", autoApply: true, company: "Jane Street" },
  },
  {
    id: "applied-medium-evidence-combined",
    from: "Two Sigma <no-reply@greenhouse.io>",
    subject: "Two Sigma - Your application",
    body: "Thank you for applying. Your application is currently under review and we will reach out with next steps.",
    receivedAt: "2026-09-20T09:00:00Z",
    expected: { label: "APPLIED", autoApply: true, company: "Two Sigma" },
  },

  // ---------------- OA ----------------
  {
    id: "oa-hackerrank-two-sigma",
    from: "HackerRank <support@hackerrankforwork.com>",
    subject: "Two Sigma has invited you to take a coding test",
    body: "Hi Alex,\n\nTwo Sigma has invited you to complete a HackerRank coding challenge for the Quantitative Researcher Intern role. Please complete the test by December 15, 2026 at 11:59 PM ET. The test is 90 minutes long.",
    receivedAt: "2026-12-01T15:00:00Z",
    expected: { label: "OA_INVITE", autoApply: true, company: "Two Sigma", deadline: "2026-12-16T04:59:00.000Z" },
  },
  {
    id: "oa-codesignal-capital-one",
    from: "CodeSignal <noreply@codesignal.com>",
    subject: "Capital One invites you to take a CodeSignal assessment",
    body: "Capital One invites you to take the General Coding Assessment. Please complete it within 7 days of receiving this email.",
    receivedAt: "2026-11-20T10:00:00Z",
    expected: { label: "OA_INVITE", autoApply: true, company: "Capital One", deadline: "2026-11-27T10:00:00.000Z" },
  },
  {
    id: "oa-company-domain-imc",
    from: "IMC Trading Recruiting <recruiting@imc.com>",
    subject: "IMC - Next Steps",
    body: "Thank you for applying to IMC. We'd like to invite you to complete our online assessment. Please complete it before Friday, November 20.",
    receivedAt: "2026-11-10T13:00:00Z",
    expected: { label: "OA_INVITE", autoApply: true, company: "IMC", deadline: "2026-11-21T04:59:00.000Z" },
  },
  {
    id: "oa-numeric-date-optiver",
    from: "Optiver <noreply@hackerrank.com>",
    subject: "Optiver Online Assessment",
    body: "Please complete the assessment by 12/04/2026. Good luck!",
    receivedAt: "2026-11-28T08:00:00Z",
    expected: { label: "OA_INVITE", autoApply: true, company: "Optiver", deadline: "2026-12-05T04:59:00.000Z" },
  },

  // ---------------- INTERVIEW ----------------
  {
    id: "interview-greenhouse-jane-street",
    from: "Jane Street Recruiting <no-reply@greenhouse.io>",
    subject: "Interview Invitation - Jane Street",
    body: "We'd like to invite you to a technical phone interview for the Software Engineer Intern position. Please share your availability for a 60 minute interview over the next two weeks.",
    receivedAt: "2026-10-05T17:00:00Z",
    expected: { label: "INTERVIEW", autoApply: true, company: "Jane Street", role: "Software Engineer Intern" },
  },
  {
    id: "interview-goodtime-robinhood",
    from: "Robinhood via GoodTime <scheduling@goodtime.io>",
    subject: "Your interview with Robinhood is confirmed",
    body: "Your interview is scheduled for Tuesday, December 8 at 2:00 PM PT. You'll meet with two engineers from the team.",
    receivedAt: "2026-12-02T20:00:00Z",
    expected: { label: "INTERVIEW", autoApply: true, company: "Robinhood", deadline: "2026-12-08T22:00:00.000Z" },
  },
  {
    id: "interview-recruiter-gmail-akuna",
    from: "Sarah Kim <sarah.kim.recruits@gmail.com>",
    subject: "Next steps - Akuna Capital",
    body: "Hi Alex, I'm reaching out on behalf of Akuna Capital. We'd love to schedule a 30-minute phone screen with you this week.",
    receivedAt: "2026-10-14T15:20:00Z",
    expected: { label: "INTERVIEW", autoApply: true, company: "Akuna Capital" },
  },
  {
    id: "interview-superday-goldman",
    from: "Goldman Sachs <gs-campus@gs.com>",
    subject: "Goldman Sachs Superday Invitation",
    body: "Congratulations! We are pleased to invite you to our Superday. Details will follow.",
    receivedAt: "2026-10-20T13:00:00Z",
    expected: { label: "INTERVIEW", autoApply: true, company: "Goldman Sachs" },
  },
  {
    id: "interview-offer-wording-trap",
    from: "Datadog Recruiting <recruiting@datadoghq.com>",
    subject: "Datadog - Interview Invitation",
    body: "We're excited to offer you the opportunity to interview for the Software Engineering Intern role. Please use the link below to schedule your interview.",
    receivedAt: "2026-10-22T16:00:00Z",
    expected: { label: "INTERVIEW", autoApply: true, company: "Datadog" },
  },

  // ---------------- REJECTION ----------------
  {
    id: "rejection-greenhouse-citadel",
    from: '"Citadel Securities" <no-reply@us.greenhouse-mail.io>',
    subject: "Update on your application to Citadel Securities",
    body: "Thank you for your interest in Citadel Securities. After careful consideration, we have decided to move forward with other candidates whose experience more closely matches our needs.",
    receivedAt: "2026-10-28T19:00:00Z",
    expected: { label: "REJECTION", autoApply: true, company: "Citadel Securities" },
  },
  {
    id: "rejection-lever-stripe-contraction",
    from: "Stripe <no-reply@hire.lever.co>",
    subject: "Following up on your Stripe application",
    body: "Hi Alex,\n\nUnfortunately, we won't be moving forward with your application at this time. We appreciate your interest.",
    receivedAt: "2026-11-02T18:00:00Z",
    expected: { label: "REJECTION", autoApply: true, company: "Stripe" },
  },
  {
    id: "rejection-position-filled-palantir",
    from: "careers@palantir.com",
    subject: "Palantir Application Update",
    body: "Thank you for applying. The position has been filled, but we encourage you to apply for future openings.",
    receivedAt: "2026-11-05T14:00:00Z",
    expected: { label: "REJECTION", autoApply: true, company: "Palantir" },
  },
  {
    id: "rejection-after-interview",
    from: "Robinhood Recruiting <no-reply@greenhouse.io>",
    subject: "Update on your interview",
    body: "Thank you for taking the time to interview with us. Unfortunately, we will not be moving forward with your candidacy.",
    receivedAt: "2026-12-09T01:00:00Z",
    expected: { label: "REJECTION", autoApply: true, company: "Robinhood" },
  },

  // ---------------- OFFER ----------------
  {
    id: "offer-jane-street",
    from: "Emily Chen <emily.chen@janestreet.com>",
    subject: "Jane Street Internship Offer",
    body: "Congratulations! I'm thrilled to extend you an offer to join Jane Street as a Software Engineer Intern this summer. Your offer letter is attached; please sign the offer by January 15.",
    receivedAt: "2026-11-30T21:00:00Z",
    expected: { label: "OFFER", autoApply: true, company: "Jane Street", role: "Software Engineer Intern" },
  },

  // ---------------- NOT RECRUITING ----------------
  {
    id: "not-linkedin-job-alert",
    from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>",
    subject: "30+ new jobs for Software Engineer Intern",
    body: "New jobs matching your preferences. Citadel is hiring a Software Engineer Intern. Apply now to be one of the first applicants.",
    receivedAt: "2026-11-01T12:00:00Z",
    hasListUnsubscribe: true,
    expected: { label: "NOT_RECRUITING", autoApply: true },
  },
  {
    id: "not-handshake-career-fair",
    from: "Handshake <notifications@joinhandshake.com>",
    subject: "Upcoming career fair: Fall Tech Expo",
    body: "Register now for the virtual career fair. Meet recruiters from top companies and land interviews!",
    receivedAt: "2026-10-01T12:00:00Z",
    hasListUnsubscribe: true,
    expected: { label: "NOT_RECRUITING", autoApply: true },
  },
  {
    id: "not-newsletter-weak-words",
    from: "Morning Brew <crew@morningbrew.com>",
    subject: "Markets slide as tech stumbles",
    body: "Unfortunately for investors, the Nasdaq fell 3%. In an interview, the CEO said demand remains strong.",
    receivedAt: "2026-11-11T11:00:00Z",
    hasListUnsubscribe: true,
    expected: { label: "NOT_RECRUITING", autoApply: true },
  },
  {
    id: "not-personal",
    from: "Mom <mom.family@gmail.com>",
    subject: "Dinner Sunday?",
    body: "Are you coming home this weekend? Dad is making lasagna.",
    receivedAt: "2026-11-12T23:00:00Z",
    expected: { label: "NOT_RECRUITING", autoApply: true },
  },
  {
    id: "not-receipt",
    from: "Amazon.com <shipment-tracking@amazon.com>",
    subject: "Your package has shipped",
    body: "Your order of USB-C cable has shipped and will arrive Thursday.",
    receivedAt: "2026-11-13T09:00:00Z",
    expected: { label: "NOT_RECRUITING", autoApply: true },
  },
  {
    id: "review-platform-without-status",
    from: "Greenhouse <no-reply@greenhouse.io>",
    subject: "Your Greenhouse MyJobs profile",
    body: "Manage your profile and see all your applications in one place.",
    receivedAt: "2026-10-03T12:00:00Z",
    expected: { label: "NOT_RECRUITING", autoApply: false },
  },
];
