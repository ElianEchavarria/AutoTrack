import { describe, expect, it } from "vitest";
import { cleanCompany, companyFromDisplayName, extractCompany, extractRole } from "./extract";
import { registrableDomain, senderKind } from "./senders";
import { stripQuotedReplies } from "./text";

describe("cleanCompany", () => {
  it.each([
    ["Goldman Sachs Superday Invitation", "Goldman Sachs"],
    ["The Trade Desk", "Trade Desk"],
    ["Citadel's online assessment", "Citadel"],
    ["Acme, Inc.", "Acme"],
    ["D. E. Shaw & Co.", "D. E. Shaw"],
    ["IMC. We'd like", "IMC"],
    ["Interview Invitation", null],
    ["Summer 2027", null],
    ["T-Mobile-thanks", "T-Mobile"],
    ["Acme_careers", "Acme"],
  ])("%s -> %s", (raw, expected) => {
    expect(cleanCompany(raw)).toBe(expected);
  });
});

describe("companyFromDisplayName", () => {
  it.each([
    ["Citadel Recruiting", "Citadel"],
    ["Jane Doe at Stripe", "Stripe"],
    ["Robinhood via GoodTime", "Robinhood"],
    ["Greenhouse", null],
    ["HackerRank Team", null],
    [null, null],
  ])("%s -> %s", (name, expected) => {
    expect(companyFromDisplayName(name)).toBe(expected);
  });
});

describe("extractCompany", () => {
  it("records the employer domain only when the employer sent the email", () => {
    const direct = extractCompany({ fromName: "Recruiting", fromAddress: "r@careers.janestreet.com", fromDomain: "careers.janestreet.com", senderKind: "other", subject: "Hello", body: "" });
    expect(direct.companyDomain).toBe("janestreet.com");

    const viaAts = extractCompany({ fromName: "Jane Street", fromAddress: "no-reply@greenhouse.io", fromDomain: "greenhouse.io", senderKind: "ats", subject: "Hello", body: "" });
    expect(viaAts).toEqual({ company: "Jane Street", companyDomain: null });
  });
});

// Each case is a real subject/sender from a first mailbox scan that previously produced a
// wrong company (the owner's name is replaced with "Alex").
describe("extractCompany on real-world failures", () => {
  const extract = (fromAddress: string, subject: string, fromName: string | null = null) => {
    const fromDomain = fromAddress.split("@")[1]!;
    return extractCompany({ fromName, fromAddress, fromDomain, senderKind: senderKind(fromDomain), subject, body: "", selfNames: ["Alex Rivera"] }).company;
  };

  it.each([
    ["no-reply@nytimes.com", "Thank you for applying to The New York Times - Frontend Engineering Intern", "New York Times"],
    ["do_not_reply@intuit.com", "Intuit - Complete Your Online Assessment - Summer 2027: Software Engineering Intern - Full Stack", "Intuit"],
    ["att@myworkday.com", "Application Received - R-122670 AT&T Technology Development Program Internship", "ATT"],
    ["tmobile@myworkday.com", "Got it! Application received for: REQ380886 Summer 2027 Software Engineering Internship", "Tmobile"],
    ["wexinc@myworkday.com", "Thank You for Applying", "WEX"],
    ["do-not-reply@criteriacorp.com", "Next steps with Rokt: Skills Assessment", "Rokt"],
    ["mailer@transactional.talemetryservice.com", "Your Application for Data Analyst (Power Control Center), Emerging Talent Intern (Spring) at the Metropolitan Transportation Authority", "Metropolitan Transportation Authority"],
    ["careers@lockheedmartin.vssend.com", "Alex, we have received your application", "Lockheedmartin"],
    ["no-reply@riotgames.com", "[RIOT GAMES] Thank you for applying -  Software Engineering Intern - Summer 2027 (Remote)", "Riot Games"],
    ["no-reply@email.zenginehq.com", "T. Howard Foundation Internship Program: Update", "T. Howard Foundation"],
    ["digest@fastprep.io", "FastPrep Weekly Digest - Oct 12 - Oct 18", "FastPrep"],
    ["no-reply@godaddy.com", "Thank you for applying to Events/University Recruiting", "Godaddy"],
    ["migmartinez@microsoft.com", "Thank You for Applying \u2013 Discover Tech Careers at Microsoft NYC", "Microsoft"],
  ])("%s: %s -> %s", (from, subject, expected) => {
    expect(extract(from, subject)).toBe(expected);
  });

  it.each([
    ["T-Mobile-thanks", "tmobile@myworkday.com", "T-Mobile"],
    ["hello@breakthroughtech.org", "no-reply@formassembly.com", "Breakthroughtech"],
  ])("display name %s via %s -> %s", (fromName, from, expected) => {
    expect(extract(from, "Your Application Has Been Received", fromName)).toBe(expected);
  });

  it("never returns the mailbox owner's name", () => {
    expect(extract("hello@startup.dev", "Alex Rivera - next steps")).toBe("Startup");
  });
});

describe("extractRole", () => {
  it.each([
    ["Thanks", "Thank you for applying for the Quantitative Trader Intern (NYC) position.", "Quantitative Trader Intern"],
    ["Citadel - Software Engineering Intern - Application received", "", "Software Engineering Intern"],
    ["Interview for Data Science Intern", "", "Data Science Intern"],
    ["Hello", "We loved meeting you.", null],
  ])("%s / %s", (subject, body, expected) => {
    expect(extractRole(subject, body)).toBe(expected);
  });
});

describe("registrableDomain", () => {
  it("handles subdomains and multi-part suffixes", () => {
    expect(registrableDomain("mail.careers.janestreet.com")).toBe("janestreet.com");
    expect(registrableDomain("jobs.example.co.uk")).toBe("example.co.uk");
  });
});

describe("stripQuotedReplies", () => {
  it("keeps only the newest message", () => {
    const text = "New content here\n\nOn Tue, Nov 3, 2026 at 10:00 AM Bob <b@x.com> wrote:\n> old content";
    expect(stripQuotedReplies(text).trim()).toBe("New content here");
  });

  it("drops inline '>' quoted lines", () => {
    expect(stripQuotedReplies("Yes\n> quoted\nThanks")).toBe("Yes\nThanks");
  });
});
