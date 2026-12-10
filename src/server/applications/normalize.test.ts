import { describe, expect, it } from "vitest";
import { companyMatchKey, normalizeCompanyName, normalizeRole, sameRole } from "./normalize";

describe("normalizeCompanyName", () => {
  it.each([
    ["Citadel LLC", "citadel"],
    ["Citadel, Inc.", "citadel"],
    ["The Trade Desk", "trade desk"],
    ["D. E. Shaw & Co.", "d e shaw"],
    ["Société Générale", "societe generale"],
    ["Foo Holdings Co Ltd", "foo holdings"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeCompanyName(input)).toBe(expected);
  });

  it("never merges distinct entities on its own", () => {
    expect(normalizeCompanyName("Citadel")).not.toBe(normalizeCompanyName("Citadel Securities"));
  });
});

describe("normalizeRole", () => {
  it.each([
    ["Software Engineer Intern, Summer 2027 (NYC) - R12345", "software engineer intern"],
    ["Software Engineering Internship", "software engineer intern"],
    ["SWE Intern", "software engineer intern"],
    ["2027 Quantitative Trader Intern - New York", "quantitative trader intern"],
    [null, ""],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeRole(input)).toBe(expected);
  });
});

describe("companyMatchKey", () => {
  it("matches the same company written differently", () => {
    expect(companyMatchKey("Riot Games")).toBe(companyMatchKey("Riotgames"));
    expect(companyMatchKey("AT&T")).toBe(companyMatchKey("ATT"));
    expect(companyMatchKey("Lockheed Martin")).toBe(companyMatchKey("Lockheedmartin"));
    expect(companyMatchKey("Citadel")).not.toBe(companyMatchKey("Citadel Securities"));
  });
});

describe("sameRole", () => {
  it.each([
    ["software engineer intern", "software engineer intern full stack", true],
    ["data science intern", "data science interns", true],
    ["data analyst intern", "data engineer intern", false],
    ["intern", "quantitative trader intern", false],
    ["", "software engineer intern", false],
  ])("%s ~ %s -> %s", (a, b, expected) => {
    expect(sameRole(a, b)).toBe(expected);
  });
});
