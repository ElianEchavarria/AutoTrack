import { afterAll, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { prisma } from "@/server/db";
import type { GmailClient } from "@/server/gmail/client";
import { GmailApiError } from "@/server/gmail/errors";
import type { GmailMessage } from "@/server/gmail/types";
import { runIncrementalSync, SyncIncompleteError } from "./sync";

if (!new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname.endsWith("_test")) {
  throw new Error("Integration tests must run against a *_test database (use `npm run test:int`).");
}

beforeEach(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
});
afterAll(async () => {
  await prisma.$disconnect();
});

const b64 = (s: string) => Buffer.from(s).toString("base64url");

function gmailMessage(id: string, from: string, subject: string, body: string): GmailMessage {
  return {
    id,
    threadId: `t-${id}`,
    internalDate: String(Date.parse("2026-12-08T15:00:00Z")),
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "From", value: from },
        { name: "Subject", value: subject },
      ],
      body: { data: b64(body) },
    },
  };
}

const MESSAGES: Record<string, GmailMessage> = {
  applied: gmailMessage(
    "applied",
    "Stripe <no-reply@greenhouse.io>",
    "Thank you for applying to Stripe",
    "Hi, thank you for applying to the Software Engineer Intern role at Stripe. We have received your application.",
  ),
  newsletter: gmailMessage("newsletter", "News <news@example.com>", "Your weekly roundup", "Top stories this week."),
};

function fakeGmail(overrides: Partial<Record<"listHistory" | "getProfile" | "listAllMessageIds", ReturnType<typeof vi.fn>>> = {}) {
  return {
    getMessage: vi.fn(async (id: string) => {
      const m = MESSAGES[id];
      if (!m) throw new GmailApiError(404, "notFound", "gone");
      return m;
    }),
    listHistory: vi.fn(),
    getProfile: vi.fn(),
    listAllMessageIds: vi.fn(),
    ...overrides,
  } as unknown as GmailClient;
}

async function activeUser(historyId = "100") {
  const user = await prisma.user.create({ data: { email: "sync@test.dev" } });
  await prisma.gmailSync.create({ data: { userId: user.id, status: "ACTIVE", historyId, lastSyncedAt: new Date("2026-12-01T00:00:00Z") } });
  return user;
}

describe("runIncrementalSync (Postgres)", () => {
  it("processes new mail from history and advances the cursor", async () => {
    const user = await activeUser();
    const gmail = fakeGmail({
      listHistory: vi.fn(async () => ({
        history: [{ id: "101", messagesAdded: [{ message: { id: "applied", threadId: "t", labelIds: ["INBOX"] } }, { message: { id: "newsletter", threadId: "t2", labelIds: ["INBOX"] } }, { message: { id: "deleted", threadId: "t3", labelIds: ["INBOX"] } }] }],
        historyId: "130",
      })),
    });

    const result = await runIncrementalSync(user.id, gmail);
    expect(result).toMatchObject({ status: "synced", mode: "history", found: 3, outcomes: { applied: 1, not_recruiting: 1, gone: 1, failed: 0 } });
    expect((await prisma.gmailSync.findUniqueOrThrow({ where: { userId: user.id } })).historyId).toBe("130");
    expect(await prisma.application.count({ where: { userId: user.id } })).toBe(1);

    // The same notification again: stored messages (even non-recruiting ones, by id) cost no
    // Gmail fetch; only the deleted one is tried again.
    const getMessage = gmail.getMessage as unknown as Mock;
    getMessage.mockClear();
    await runIncrementalSync(user.id, gmail);
    expect(getMessage.mock.calls).toEqual([["deleted"]]);
  });

  it("re-scans since the last sync when the history cursor has expired", async () => {
    const user = await activeUser("5");
    const gmail = fakeGmail({
      listHistory: vi.fn(async () => Promise.reject(new GmailApiError(404, "notFound", "Requested entity was not found."))),
      getProfile: vi.fn(async () => ({ emailAddress: "sync@test.dev", historyId: "900", messagesTotal: 2 })),
      listAllMessageIds: vi.fn(async () => ["applied"]),
    });

    const result = await runIncrementalSync(user.id, gmail);
    expect(result).toMatchObject({ status: "synced", mode: "gap_rescan", outcomes: { applied: 1 } });
    // From one day before the last good sync.
    expect((gmail.listAllMessageIds as unknown as Mock).mock.calls[0]![0]).toMatch(new RegExp(`^after:${Date.parse("2026-11-30T00:00:00Z") / 1000} `));
    expect((await prisma.gmailSync.findUniqueOrThrow({ where: { userId: user.id } })).historyId).toBe("900");
  });

  it("does nothing while a backfill is running (it records its own cursor)", async () => {
    const user = await prisma.user.create({ data: { email: "bf@test.dev" } });
    await prisma.gmailSync.create({ data: { userId: user.id, status: "BACKFILLING" } });
    const gmail = fakeGmail();
    expect(await runIncrementalSync(user.id, gmail)).toEqual({ status: "skipped", reason: "status_backfilling" });
    expect(gmail.listHistory).not.toHaveBeenCalled();
  });

  describe("when a message fails", () => {
    const history = () => vi.fn(async () => ({ history: [{ id: "101", messagesAdded: [{ message: { id: "applied", threadId: "t", labelIds: ["INBOX"] } }] }], historyId: "130" }));
    const cursor = async (userId: string) => (await prisma.gmailSync.findUniqueOrThrow({ where: { userId } })).historyId;
    const unavailable = () => new GmailApiError(503, "backendError", "try later");

    it("tries it once more within the same sync", async () => {
      const user = await activeUser();
      const gmail = fakeGmail({ listHistory: history() });
      (gmail.getMessage as unknown as Mock).mockRejectedValueOnce(unavailable());
      expect(await runIncrementalSync(user.id, gmail)).toMatchObject({ outcomes: { applied: 1, failed: 0 } });
      expect(await cursor(user.id)).toBe("130");
    });

    it("keeps the cursor, so the job's retry doesn't lose the email", async () => {
      const user = await activeUser();
      const gmail = fakeGmail({ listHistory: history() });
      (gmail.getMessage as unknown as Mock).mockRejectedValueOnce(unavailable()).mockRejectedValueOnce(unavailable());
      await expect(runIncrementalSync(user.id, gmail)).rejects.toBeInstanceOf(SyncIncompleteError);
      expect(await cursor(user.id)).toBe("100");

      await runIncrementalSync(user.id, gmail);
      expect(await cursor(user.id)).toBe("130");
      expect(await prisma.application.count({ where: { userId: user.id } })).toBe(1);
    });

    it("moves past it on the last attempt, so one bad message can't block the mailbox", async () => {
      const user = await activeUser();
      const gmail = fakeGmail({ listHistory: history() });
      (gmail.getMessage as unknown as Mock).mockRejectedValue(unavailable());
      expect(await runIncrementalSync(user.id, gmail, { finalAttempt: true })).toMatchObject({ outcomes: { failed: 1 } });
      expect(await cursor(user.id)).toBe("130");
    });
  });

  it("never moves the cursor backwards", async () => {
    const user = await activeUser("500");
    const gmail = fakeGmail({ listHistory: vi.fn(async () => ({ historyId: "400" })) });
    await runIncrementalSync(user.id, gmail);
    expect((await prisma.gmailSync.findUniqueOrThrow({ where: { userId: user.id } })).historyId).toBe("500");
  });
});
