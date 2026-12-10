import type { ApplicationStatus } from "@/generated/prisma/enums";

/** Serializable card shape passed from the server component to the client board. */
export interface BoardCard {
  id: string;
  company: string;
  role: string;
  status: ApplicationStatus;
  appliedAt: string | null;
  nextDeadline: string | null;
  /** Within 48 hours, computed on the server so rendering stays pure. */
  deadlineSoon: boolean;
  manual: boolean;
  /** Set when a manual override hides a different, newer status from email. */
  suggestedStatus: ApplicationStatus | null;
}
