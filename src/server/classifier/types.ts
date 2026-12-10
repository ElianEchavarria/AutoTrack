import type { EmailClassification } from "@/generated/prisma/enums";

export type Label = EmailClassification;

export interface ClassifierInput {
  from: { name: string | null; address: string; domain: string };
  subject: string;
  /** Plain-text body. Bodies never leave process memory. */
  text: string;
  receivedAt: Date;
  hasListUnsubscribe?: boolean;
  /** IANA zone for interpreting dates without a zone ("due December 15"). */
  timeZone?: string;
  /** The mailbox owner's name, so a greeting ("Elian, we received...") isn't read as a company. */
  selfNames?: readonly string[];
}

export interface ClassificationResult {
  label: Label;
  /** 0..1. Below AUTO_APPLY_THRESHOLD the email goes to review (and, from Phase 3, the LLM). */
  confidence: number;
  /** Which rule decided, e.g. "rej.other_candidates" or "no_signal". Stored for debugging and evals. */
  rule: string;
  company: string | null;
  /** Registrable company domain when the sender is the employer itself, e.g. "janestreet.com". */
  companyDomain: string | null;
  role: string | null;
  deadline: Date | null;
  /** Per-label scores, for the eval report and debugging. */
  scores: Partial<Record<Label, number>>;
}

/** Confidence at or above which a classification changes the board without review. */
export const AUTO_APPLY_THRESHOLD = 0.8;
