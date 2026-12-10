import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/db", () => ({ prisma: {} }));
vi.mock("@/server/queue/queues", () => ({ enqueueSync: vi.fn() }));

const { handlePush } = await import("./handle-push");
const { PushAuthError } = await import("./verify");
const { historyIdGreater, parsePushBody } = await import("./notification");

const pushBody = (data: unknown, messageId = "m-1") => ({
  message: { data: Buffer.from(JSON.stringify(data)).toString("base64"), messageId },
  subscription: "projects/p/subscriptions/s",
});

function request(body: unknown, auth = "Bearer ok") {
  return new Request("http://localhost/api/gmail/push", {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function deps(overrides: Partial<Parameters<typeof handlePush>[1]> = {}) {
  return {
    verify: vi.fn(async () => ({}) as never),
    findSync: vi.fn(async () => ({ userId: "u1", status: "ACTIVE", historyId: "100" })),
    enqueue: vi.fn(async () => true),
    ...overrides,
  };
}

describe("parsePushBody", () => {
  it("decodes Gmail's notification", () => {
    expect(parsePushBody(pushBody({ emailAddress: "Me@Gmail.com", historyId: 12345 }))).toEqual({
      emailAddress: "me@gmail.com",
      historyId: "12345",
      pubsubMessageId: "m-1",
    });
  });

  it("rejects anything else", () => {
    expect(parsePushBody(null)).toBeNull();
    expect(parsePushBody({ message: { data: "!!!" } })).toBeNull();
    expect(parsePushBody(pushBody({ emailAddress: "a@b.c" }))).toBeNull();
    expect(parsePushBody(pushBody({ emailAddress: "a@b.c", historyId: "12; DROP" }))).toBeNull();
  });
});

describe("historyIdGreater", () => {
  it("compares uint64 ids exactly, beyond Number precision", () => {
    expect(historyIdGreater("18446744073709551615", "18446744073709551614")).toBe(true);
    expect(historyIdGreater("9007199254740993", "9007199254740992")).toBe(true);
    expect(historyIdGreater("100", "100")).toBe(false);
    expect(historyIdGreater("1", null)).toBe(true);
  });
});

describe("handlePush", () => {
  it("enqueues a sync for a newer historyId and acknowledges", async () => {
    const d = deps();
    const res = await handlePush(request(pushBody({ emailAddress: "me@gmail.com", historyId: "150" })), d);
    expect(res.status).toBe(204);
    expect(d.findSync).toHaveBeenCalledWith("me@gmail.com");
    expect(d.enqueue).toHaveBeenCalledWith("u1", "150");
  });

  it("answers 401 and does nothing for an unauthenticated request", async () => {
    const d = deps({ verify: vi.fn(async () => Promise.reject(new PushAuthError("bad signature"))) });
    const res = await handlePush(request(pushBody({ emailAddress: "me@gmail.com", historyId: "150" })), d);
    expect(res.status).toBe(401);
    expect(d.findSync).not.toHaveBeenCalled();
    expect(d.enqueue).not.toHaveBeenCalled();
  });

  it("acknowledges without work when already synced past this notification (redelivery)", async () => {
    const d = deps();
    const res = await handlePush(request(pushBody({ emailAddress: "me@gmail.com", historyId: "100" })), d);
    expect(res.status).toBe(204);
    expect(d.enqueue).not.toHaveBeenCalled();
  });

  it("acknowledges notifications for unknown mailboxes and accounts still backfilling", async () => {
    for (const findSync of [vi.fn(async () => null), vi.fn(async () => ({ userId: "u1", status: "BACKFILLING", historyId: null }))]) {
      const d = deps({ findSync });
      const res = await handlePush(request(pushBody({ emailAddress: "x@gmail.com", historyId: "5" })), d);
      expect(res.status).toBe(204);
      expect(d.enqueue).not.toHaveBeenCalled();
    }
  });

  it("acknowledges a malformed body: redelivering it can't help", async () => {
    const res = await handlePush(request({ hello: "world" }), deps());
    expect(res.status).toBe(204);
  });

  it("answers 500 when the queue is down, so Pub/Sub retries", async () => {
    const d = deps({ enqueue: vi.fn(async () => Promise.reject(new Error("Redis down"))) });
    const res = await handlePush(request(pushBody({ emailAddress: "me@gmail.com", historyId: "150" })), d);
    expect(res.status).toBe(500);
  });
});
