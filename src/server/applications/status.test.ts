import { describe, expect, it } from "vitest";
import type { ApplicationStatus } from "@/generated/prisma/enums";
import { deriveApplicationState, deriveAutoStatus, type StatusEvent } from "./status";

const t = (day: number) => new Date(Date.UTC(2026, 9, day));
const auto = (toStatus: ApplicationStatus, day: number, createdDay = 30): StatusEvent => ({ toStatus, source: "AUTO", occurredAt: t(day), createdAt: t(createdDay) });
const manual = (toStatus: ApplicationStatus, day: number): StatusEvent => ({ toStatus, source: "MANUAL", occurredAt: t(day), createdAt: t(day) });

describe("deriveAutoStatus", () => {
  it("is independent of arrival order", () => {
    const events = [auto("APPLIED", 1), auto("OA", 5), auto("INTERVIEW", 12), auto("REJECTED", 20)];
    const shuffled = [events[3]!, events[0]!, events[2]!, events[1]!];
    expect(deriveAutoStatus(events)).toBe("REJECTED");
    expect(deriveAutoStatus(shuffled)).toBe("REJECTED");
  });

  it("does not move backwards on a resent confirmation", () => {
    expect(deriveAutoStatus([auto("APPLIED", 1), auto("INTERVIEW", 5), auto("APPLIED", 9)])).toBe("INTERVIEW");
  });

  it("follows terminal changes in either direction", () => {
    expect(deriveAutoStatus([auto("OFFER", 1), auto("REJECTED", 5)])).toBe("REJECTED");
    expect(deriveAutoStatus([auto("REJECTED", 1), auto("OFFER", 5)])).toBe("OFFER");
  });

  it("starts wherever the first email says (no confirmation email needed)", () => {
    expect(deriveAutoStatus([auto("OA", 3)])).toBe("OA");
    expect(deriveAutoStatus([])).toBeNull();
  });
});

describe("deriveApplicationState", () => {
  it("lets a manual override beat newer automation, but reports what automation sees", () => {
    const events = [auto("APPLIED", 1), manual("INTERVIEW", 4), auto("REJECTED", 10)];
    expect(deriveApplicationState(events, true)).toMatchObject({ status: "INTERVIEW", autoStatus: "REJECTED" });
  });

  it("returns to the automated status when the override is cleared", () => {
    const events = [auto("APPLIED", 1), manual("INTERVIEW", 4), auto("REJECTED", 10)];
    expect(deriveApplicationState(events, false)?.status).toBe("REJECTED");
  });

  it("uses the latest manual move", () => {
    expect(deriveApplicationState([manual("OA", 2), manual("OFFER", 3)], true)?.status).toBe("OFFER");
  });

  it("derives appliedAt and lastEmailAt from real-world time", () => {
    const state = deriveApplicationState([auto("INTERVIEW", 12), auto("APPLIED", 2), auto("OA", 6)], false);
    expect(state).toMatchObject({ appliedAt: t(2), lastEmailAt: t(12) });
  });
});
