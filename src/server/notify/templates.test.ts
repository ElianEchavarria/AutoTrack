import { describe, expect, it } from "vitest";
import { digestIsEmpty, relativeHours, renderDigest, renderReminder, type DigestData } from "./templates";

const NOW = new Date("2026-12-09T12:00:00Z");

describe("renderReminder", () => {
  it("states what, when and where in the subject and body, in the user's time zone", () => {
    const email = renderReminder({
      kind: "OA_DEADLINE",
      company: "Two Sigma",
      role: "Quantitative Researcher Intern",
      dueAt: new Date("2026-12-10T04:59:00Z"),
      now: NOW,
      timeZone: "America/New_York",
      appUrl: "https://app.test",
    });
    expect(email.subject).toBe("Online assessment due in 17 hours: Two Sigma (Quantitative Researcher Intern)");
    expect(email.text).toContain("Wed, Dec 9, 11:59 PM EST");
    expect(email.html).toContain("https://app.test/board");
    expect(email.html).toContain("https://app.test/settings");
  });

  it("escapes company and role names taken from emails", () => {
    const email = renderReminder({
      kind: "INTERVIEW",
      company: `<img src=x onerror="alert(1)">`,
      role: "Intern & Co",
      dueAt: new Date("2026-12-11T12:00:00Z"),
      now: NOW,
      timeZone: "UTC",
      appUrl: "https://app.test",
    });
    expect(email.html).not.toContain("<img");
    expect(email.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(email.html).toContain("Intern &amp; Co");
  });

  it("leaves out an unknown role", () => {
    const email = renderReminder({
      kind: "INTERVIEW",
      company: "Acme",
      role: "Unknown role",
      dueAt: new Date("2026-12-11T12:00:00Z"),
      now: NOW,
      timeZone: "UTC",
      appUrl: "https://app.test",
    });
    expect(email.subject).toBe("Interview in 2 days: Acme");
  });
});

describe("relativeHours", () => {
  it("rounds like a person would", () => {
    expect(relativeHours(new Date(NOW.getTime() + 3600_000), NOW)).toBe("in 1 hour");
    expect(relativeHours(new Date(NOW.getTime() + 47.6 * 3600_000), NOW)).toBe("in 2 days");
  });
});

describe("renderDigest", () => {
  const base: DigestData = {
    timeZone: "America/New_York",
    appUrl: "https://app.test",
    now: NOW,
    appliedThisWeek: [],
    pendingOAs: [],
    upcomingInterviews: [],
    noResponse: [],
    reviewCount: 0,
  };

  it("lists each section and counts in the subject", () => {
    const email = renderDigest({
      ...base,
      appliedThisWeek: [{ company: "Stripe", role: "SWE Intern", date: new Date("2026-12-07T15:00:00Z") }],
      pendingOAs: [{ company: "Two Sigma", role: "QR Intern", date: new Date("2026-12-12T04:59:00Z") }],
      noResponse: [{ company: "Citadel", role: "SWE Intern", date: new Date("2026-11-10T12:00:00Z") }],
      reviewCount: 3,
    });
    expect(email.subject).toBe("Your week: 1 application sent, 1 OA pending");
    expect(email.text).toContain("- Stripe, SWE Intern (Dec 7)");
    expect(email.text).toContain("- Two Sigma, QR Intern (due Fri, Dec 11, 11:59 PM EST)");
    expect(email.text).toContain("- Citadel, SWE Intern (29 days)");
    expect(email.text).toContain("3 email(s) need your review");
    // An empty optional section (interviews) is left out entirely.
    expect(email.text).not.toContain("Upcoming interviews");
  });

  it("caps long sections", () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ company: `Co ${i}`, role: "Intern", date: NOW }));
    expect(renderDigest({ ...base, appliedThisWeek: many }).text).toContain("and 4 more");
  });

  it("knows when there is nothing to say", () => {
    expect(digestIsEmpty(base)).toBe(true);
    expect(digestIsEmpty({ ...base, reviewCount: 1 })).toBe(false);
  });
});
