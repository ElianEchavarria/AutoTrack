import { describe, expect, it } from "vitest";
import { planReminders, relevantDeadlineKeys, type DeadlineEmail } from "./plan";

const NOW = new Date("2026-12-09T12:00:00Z");
const inHours = (h: number) => new Date(NOW.getTime() + h * 3600_000);
const oa = (dueInHours: number, emailId = "e1"): DeadlineEmail => ({
  emailId,
  classification: "OA_INVITE",
  extractedDeadline: inHours(dueInHours),
});

const summary = (plan: ReturnType<typeof planReminders>) => plan.map((r) => `${r.kind} ${r.leadHours}h @${(r.sendAt.getTime() - NOW.getTime()) / 3600_000}h`);

describe("planReminders", () => {
  it("schedules 48h and 24h reminders for a deadline a week out", () => {
    expect(summary(planReminders([oa(168)], "OA", NOW))).toEqual(["OA_DEADLINE 48h @120h", "OA_DEADLINE 24h @144h"]);
  });

  it("skips a lead time that has already passed", () => {
    expect(summary(planReminders([oa(30)], "OA", NOW))).toEqual(["OA_DEADLINE 24h @6h"]);
  });

  it("sends one reminder right away when the deadline is less than a day out", () => {
    expect(summary(planReminders([oa(10)], "OA", NOW))).toEqual(["OA_DEADLINE 24h @0h"]);
  });

  it("doesn't remind about past deadlines or ones under an hour away", () => {
    expect(planReminders([oa(-5), oa(0.5)], "OA", NOW)).toEqual([]);
  });

  it("schedules interview reminders, and only for emails that imply a deadline", () => {
    const emails: DeadlineEmail[] = [
      { emailId: "i", classification: "INTERVIEW", extractedDeadline: inHours(72) },
      { emailId: "a", classification: "APPLIED", extractedDeadline: inHours(72) },
      { emailId: "n", classification: "OA_INVITE", extractedDeadline: null },
    ];
    expect(summary(planReminders(emails, "INTERVIEW", NOW))).toEqual(["INTERVIEW 48h @24h", "INTERVIEW 24h @48h"]);
  });

  it("plans nothing for rejected or offered applications", () => {
    expect(planReminders([oa(72)], "REJECTED", NOW)).toEqual([]);
    expect(planReminders([oa(72)], "OFFER", NOW)).toEqual([]);
  });

  it("drops OA reminders once the application has moved on to interviews", () => {
    expect(planReminders([oa(72)], "INTERVIEW", NOW)).toEqual([]);
  });

  it("plans one reminder per deadline when several emails mention it", () => {
    expect(planReminders([oa(72, "invite"), oa(72, "platform-nudge")], "OA", NOW)).toHaveLength(2);
  });
});

describe("relevantDeadlineKeys", () => {
  it("keeps a deadline whose lead time just passed, so an undispatched reminder still goes out", () => {
    // 47h out: the 48h reminder's send time passed an hour ago; it isn't planned anymore but is still relevant.
    expect(planReminders([oa(47)], "OA", NOW).map((r) => r.leadHours)).toEqual([24]);
    expect(relevantDeadlineKeys([oa(47)], "OA", NOW).size).toBe(1);
  });

  it("drops deadlines that passed or no longer apply", () => {
    expect(relevantDeadlineKeys([oa(-1)], "OA", NOW).size).toBe(0);
    expect(relevantDeadlineKeys([oa(72)], "REJECTED", NOW).size).toBe(0);
  });
});
