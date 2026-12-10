import { describe, expect, it } from "vitest";
import { withTimeout } from "./connection";

describe("withTimeout", () => {
  it("passes through a value that arrives in time", async () => {
    await expect(withTimeout(Promise.resolve(42), 50, "op")).resolves.toBe(42);
  });

  it("rejects with a named error when the promise hangs", async () => {
    await expect(withTimeout(new Promise(() => {}), 20, "Enqueue backfill")).rejects.toThrow("Enqueue backfill timed out after 20ms");
  });
});
