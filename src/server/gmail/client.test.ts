import { describe, expect, it, vi } from "vitest";
import { backoffMs, GmailClient } from "./client";
import { GmailApiDisabledError, GmailApiError, GmailAuthError } from "./errors";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

function setup(responses: Response[]) {
  const fetchImpl = vi.fn(async () => responses.shift() ?? json(500, {}));
  const getAccessToken = vi.fn(async (opts?: { forceRefresh?: boolean }) => (opts?.forceRefresh ? "fresh" : "stale"));
  const sleep = vi.fn(async () => {});
  const client = new GmailClient({ fetchImpl, getAccessToken, sleep, maxRetries: 3 });
  return { client, fetchImpl, getAccessToken, sleep };
}

describe("GmailClient", () => {
  it("retries 429 / 5xx with backoff, honoring Retry-After", async () => {
    const { client, fetchImpl, sleep } = setup([
      json(429, {}, { "Retry-After": "2" }),
      json(503, {}),
      json(200, { emailAddress: "me@x.com", historyId: "42", messagesTotal: 1 }),
    ]);
    await expect(client.getProfile()).resolves.toMatchObject({ historyId: "42" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenNthCalledWith(1, 2000);
  });

  it("retries 403 only when it is a rate limit", async () => {
    const rateLimited = setup([json(403, { error: { errors: [{ reason: "userRateLimitExceeded" }] } }), json(200, { messages: [] })]);
    await expect(rateLimited.client.listMessages({ q: "x" })).resolves.toEqual({ messages: [] });

    const forbidden = setup([json(403, { error: { errors: [{ reason: "insufficientPermissions" }] } })]);
    await expect(forbidden.client.listMessages({ q: "x" })).rejects.toBeInstanceOf(GmailApiError);
    expect(forbidden.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reports a disabled Gmail API clearly and without retrying (both error formats)", async () => {
    for (const body of [
      { error: { errors: [{ reason: "accessNotConfigured" }], status: "PERMISSION_DENIED" } },
      { error: { status: "PERMISSION_DENIED", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "SERVICE_DISABLED" }] } },
    ]) {
      const { client, fetchImpl } = setup([json(403, body)]);
      const err = await client.getProfile().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(GmailApiDisabledError);
      expect(err).toBeInstanceOf(GmailAuthError); // so the worker doesn't retry it
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it("refreshes the token once on 401, then gives up with GmailAuthError", async () => {
    const ok = setup([json(401, {}), json(200, { id: "m", threadId: "t" })]);
    await expect(ok.client.getMessage("m")).resolves.toMatchObject({ id: "m" });
    expect(ok.getAccessToken).toHaveBeenCalledWith({ forceRefresh: true });

    const revoked = setup([json(401, {}), json(401, {})]);
    await expect(revoked.client.getMessage("m")).rejects.toBeInstanceOf(GmailAuthError);
  });

  it("stops after maxRetries", async () => {
    const { client, fetchImpl } = setup(Array.from({ length: 10 }, () => json(500, {})));
    await expect(client.getProfile()).rejects.toMatchObject({ status: 500 });
    expect(fetchImpl).toHaveBeenCalledTimes(4); // 1 + 3 retries
  });

  it("follows pagination in listAllMessageIds", async () => {
    const { client } = setup([
      json(200, { messages: [{ id: "a", threadId: "t" }], nextPageToken: "p2" }),
      json(200, { messages: [{ id: "b", threadId: "t" }] }),
    ]);
    await expect(client.listAllMessageIds("newer_than:90d")).resolves.toEqual(["a", "b"]);
  });
});

describe("watch and stop", () => {
  it("subscribes INBOX changes to the topic with a POST", async () => {
    const { client, fetchImpl } = setup([json(200, { historyId: "9", expiration: "1765900000000" })]);
    await expect(client.watch({ topicName: "projects/p/topics/gmail", labelIds: ["INBOX"] })).resolves.toEqual({
      historyId: "9",
      expiration: "1765900000000",
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/watch");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ topicName: "projects/p/topics/gmail", labelIds: ["INBOX"], labelFilterBehavior: "INCLUDE" });
  });

  it("handles stop's empty 204 response", async () => {
    const { client } = setup([new Response(null, { status: 204 })]);
    await expect(client.stop()).resolves.toBeUndefined();
  });
});

describe("request pacing", () => {
  it("spaces request starts by minIntervalMs", async () => {
    const fetchImpl = vi.fn(async () => json(200, { emailAddress: "me@x.com", historyId: "1", messagesTotal: 0 }));
    const sleep = vi.fn(async () => {});
    const client = new GmailClient({ fetchImpl, getAccessToken: async () => "t", sleep, minIntervalMs: 25 });
    await Promise.all([client.getProfile(), client.getProfile(), client.getProfile()]);
    const waits = (sleep.mock.calls as unknown as [number][]).map(([ms]) => ms).sort((a, b) => a - b);
    expect(waits).toHaveLength(2); // the first request goes immediately
    expect(waits[0]).toBeGreaterThan(15);
    expect(waits[1]).toBeGreaterThan(40);
  });
});

describe("adaptive pacing", () => {
  it("slows down after a rate limit and speeds back up on success", async () => {
    const ok = () => json(200, { emailAddress: "me@x.com", historyId: "1", messagesTotal: 0 });
    const limited = () => json(403, { error: { errors: [{ reason: "rateLimitExceeded" }] } }, { "Retry-After": "0" });
    const { client } = setup([limited(), ok(), ok()]);
    const interval = () => (client as unknown as { intervalMs: number }).intervalMs;
    expect(interval()).toBe(25);
    await client.getProfile();
    expect(interval()).toBe(48); // doubled to 50, then one success took 2 off
    await client.getProfile();
    expect(interval()).toBe(46);
  });
});

describe("shared rate-limit pause", () => {
  it("makes the next request wait out a rate limit hit by another request", async () => {
    const { client, sleep } = setup([
      json(403, { error: { errors: [{ reason: "rateLimitExceeded" }] } }, { "Retry-After": "3" }),
      json(200, { emailAddress: "me@x.com", historyId: "1", messagesTotal: 0 }),
      json(200, { emailAddress: "me@x.com", historyId: "1", messagesTotal: 0 }),
    ]);
    await client.getProfile();
    sleep.mockClear();
    await client.getProfile(); // a different request, issued while the pause is still in effect
    expect((sleep.mock.calls[0] as unknown[] | undefined)?.[0]).toBeGreaterThan(2000);
  });
});

describe("backoffMs", () => {
  it("caps exponential backoff at 32s", () => {
    for (let i = 0; i < 20; i++) expect(backoffMs(20, null)).toBeLessThan(32_000);
  });

  it("always waits at least half of each exponential step", () => {
    for (let i = 0; i < 50; i++) {
      expect(backoffMs(0, null)).toBeGreaterThanOrEqual(500);
      expect(backoffMs(3, null)).toBeGreaterThanOrEqual(4000);
    }
  });
});
