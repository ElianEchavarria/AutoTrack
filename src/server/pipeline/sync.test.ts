import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/db", () => ({ prisma: {} }));

const { gapRescanStart, readHistory } = await import("./sync");
const { GmailApiError } = await import("@/server/gmail/errors");
type Client = Parameters<typeof readHistory>[0];

const added = (id: string, labelIds: string[] = ["INBOX"]) => ({ message: { id, threadId: `t-${id}`, labelIds } });

describe("readHistory", () => {
  it("collects new message ids across pages, deduped, skipping sent mail and filtered tabs", async () => {
    const listHistory = vi
      .fn()
      .mockResolvedValueOnce({
        history: [
          { id: "101", messagesAdded: [added("a"), added("sent", ["SENT"])] },
          { id: "102", messagesAdded: [added("social", ["INBOX", "CATEGORY_SOCIAL"]), added("a")] },
        ],
        nextPageToken: "p2",
        historyId: "105",
      })
      .mockResolvedValueOnce({ history: [{ id: "106", messagesAdded: [added("b", ["INBOX", "CATEGORY_PROMOTIONS"])] }], historyId: "110" });

    const result = await readHistory({ listHistory } as unknown as Client, "100");
    expect(result).toEqual({ ids: ["a", "b"], historyId: "110" });
    expect(listHistory).toHaveBeenNthCalledWith(2, { startHistoryId: "100", pageToken: "p2" });
  });

  it("advances the cursor even when nothing new arrived", async () => {
    const listHistory = vi.fn().mockResolvedValue({ historyId: "120" });
    expect(await readHistory({ listHistory } as unknown as Client, "100")).toEqual({ ids: [], historyId: "120" });
  });

  it("returns null when the cursor has expired (404), so the caller re-scans", async () => {
    const listHistory = vi.fn().mockRejectedValue(new GmailApiError(404, "notFound", "gone"));
    expect(await readHistory({ listHistory } as unknown as Client, "1")).toBeNull();
  });

  it("rethrows other errors for the job to retry", async () => {
    const listHistory = vi.fn().mockRejectedValue(new GmailApiError(500, undefined, "boom"));
    await expect(readHistory({ listHistory } as unknown as Client, "1")).rejects.toThrow("boom");
  });
});

describe("gapRescanStart", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  it("re-scans from a day before the last good sync", () => {
    expect(gapRescanStart(new Date("2026-11-20T08:00:00Z"), now).toISOString()).toBe("2026-11-19T08:00:00.000Z");
  });
  it("never goes back more than 90 days", () => {
    expect(gapRescanStart(new Date("2026-01-01T00:00:00Z"), now).toISOString()).toBe("2026-09-10T12:00:00.000Z");
    expect(gapRescanStart(null, now).toISOString()).toBe("2026-09-10T12:00:00.000Z");
  });
});
