import { describe, expect, it } from "vitest";
import { missingWorkerEnv, WORKER_REQUIRED_ENV } from "./config";

describe("missingWorkerEnv", () => {
  const complete = Object.fromEntries(WORKER_REQUIRED_ENV.map((k) => [k, "set"]));

  it("passes a complete environment", () => {
    expect(missingWorkerEnv(complete)).toEqual([]);
  });

  it("names every missing or blank variable (an empty AUTH_GOOGLE_ID=\"\" counts as missing)", () => {
    expect(missingWorkerEnv({ ...complete, AUTH_GOOGLE_ID: "", AUTH_GOOGLE_SECRET: "  ", REDIS_URL: undefined })).toEqual([
      "REDIS_URL",
      "AUTH_GOOGLE_ID",
      "AUTH_GOOGLE_SECRET",
    ]);
  });
});
