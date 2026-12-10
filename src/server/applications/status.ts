import type { ApplicationStatus, ChangeSource, EmailClassification } from "@/generated/prisma/enums";

/**
 * Application status is a pure function of its event log.
 *
 * Why derive instead of mutate: a 90-day backfill, live push notifications and job
 * retries deliver emails in arbitrary order. Folding the log sorted by real-world time
 * gives the same answer no matter the arrival order, so a late retry of a September
 * "application received" can never pull an October rejection back to Applied.
 */

const RANK: Record<ApplicationStatus, number> = { APPLIED: 0, OA: 1, INTERVIEW: 2, OFFER: 3, REJECTED: 3 };

export interface StatusEvent {
  toStatus: ApplicationStatus;
  source: ChangeSource;
  occurredAt: Date;
  createdAt: Date;
}

export function labelToStatus(label: EmailClassification): ApplicationStatus | null {
  switch (label) {
    case "APPLIED":
      return "APPLIED";
    case "OA_INVITE":
      return "OA";
    case "INTERVIEW":
      return "INTERVIEW";
    case "REJECTION":
      return "REJECTED";
    case "OFFER":
      return "OFFER";
    case "NOT_RECRUITING":
      return null;
  }
}

const byOccurred = (a: StatusEvent, b: StatusEvent) =>
  a.occurredAt.getTime() - b.occurredAt.getTime() || a.createdAt.getTime() - b.createdAt.getTime();

/**
 * Status implied by automated events alone. Automation only moves forward through the
 * funnel; OFFER and REJECTED share the terminal rank, so a rescinded offer or a
 * post-rejection offer is still followed. A stray "thanks for applying" resend after an
 * interview invite is ignored rather than moving the card backwards.
 */
export function deriveAutoStatus(events: readonly StatusEvent[]): ApplicationStatus | null {
  let status: ApplicationStatus | null = null;
  for (const e of events.filter((e) => e.source === "AUTO").sort(byOccurred)) {
    if (status === null || RANK[e.toStatus] >= RANK[status]) status = e.toStatus;
  }
  return status;
}

export interface DerivedState {
  status: ApplicationStatus;
  /** Status automation would show, if it differs from a manual override. */
  autoStatus: ApplicationStatus | null;
  appliedAt: Date | null;
  lastEmailAt: Date | null;
}

/** A manual override always wins: while it is set, the latest MANUAL event is the status. */
export function deriveApplicationState(events: readonly StatusEvent[], manualOverride: boolean): DerivedState | null {
  const autoStatus = deriveAutoStatus(events);
  const manual = events.filter((e) => e.source === "MANUAL").sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).at(-1);
  const status = manualOverride && manual ? manual.toStatus : autoStatus;
  if (!status) return null;

  const auto = events.filter((e) => e.source === "AUTO").sort(byOccurred);
  const appliedEvent = auto.find((e) => e.toStatus === "APPLIED") ?? auto[0];
  return {
    status,
    autoStatus,
    appliedAt: appliedEvent?.occurredAt ?? null,
    lastEmailAt: auto.at(-1)?.occurredAt ?? null,
  };
}
