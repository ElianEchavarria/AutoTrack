import type { ApplicationStatus } from "@/generated/prisma/enums";

/**
 * Board column order and presentation. Typed against the Prisma enum, so adding a
 * status to the schema without a column here is a compile error.
 */
export const BOARD_COLUMNS = [
  { status: "APPLIED", label: "Applied", accent: "bg-sky-500" },
  { status: "OA", label: "Online assessment", accent: "bg-violet-500" },
  { status: "INTERVIEW", label: "Interview", accent: "bg-amber-500" },
  { status: "OFFER", label: "Offer", accent: "bg-emerald-500" },
  { status: "REJECTED", label: "Rejected", accent: "bg-neutral-400" },
] as const satisfies ReadonlyArray<{ status: ApplicationStatus; label: string; accent: string }>;

type CoveredStatus = (typeof BOARD_COLUMNS)[number]["status"];
// Exhaustiveness: fails to compile if a status has no column.
const _exhaustive: Record<ApplicationStatus, true> = {} as Record<CoveredStatus, true>;
void _exhaustive;

export const STATUS_LABEL: Record<ApplicationStatus, string> = Object.fromEntries(
  BOARD_COLUMNS.map((c) => [c.status, c.label]),
) as Record<ApplicationStatus, string>;
