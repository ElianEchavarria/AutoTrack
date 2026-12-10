import { log } from "@/server/logger";
import { sleep as realSleep } from "@/lib/concurrency";
import { GmailApiDisabledError, GmailApiError, GmailAuthError } from "./errors";
import type { GmailHistoryPage, GmailMessage } from "./types";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_INTERVAL_MS = 1000;
const RATE_LIMIT_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);

export interface GmailClientOptions {
  /** Returns a valid access token; `forceRefresh` after a 401. */
  getAccessToken: (opts?: { forceRefresh?: boolean }) => Promise<string>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  /**
   * Minimum gap between request starts. Gmail allows ~15,000 quota units per user per
   * minute and messages.get costs 5 (about 50 requests/s); 25 ms paces us at ~40/s, so
   * a backfill stays under the limit instead of bouncing off it. 0 disables pacing.
   */
  minIntervalMs?: number;
}

/**
 * Thin, typed client over the Gmail REST API, using fetch rather than `googleapis`
 * (a ~100 MB dependency for the four endpoints we use). Handles:
 *  - 401: refresh the access token once and retry
 *  - 429 / 5xx / 403 rate-limit: exponential backoff with full jitter, honoring Retry-After
 * Every method is a read, plus `watch`/`stop`, which only (un)subscribe this app to change
 * notifications. Both are allowed under gmail.readonly; nothing here can modify mail.
 */
export class GmailClient {
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  /**
   * Gmail's rate limit is per user, shared by all our parallel requests. When one is
   * throttled, every request waits until this time instead of each hammering on alone.
   */
  private pausedUntil = 0;
  private readonly minIntervalMs: number;
  /** Current gap between request starts: AIMD between minIntervalMs and MAX_INTERVAL_MS. */
  private intervalMs: number;
  private nextSlot = 0;

  constructor(private readonly opts: GmailClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? realSleep;
    this.maxRetries = opts.maxRetries ?? 7;
    this.minIntervalMs = opts.minIntervalMs ?? 25;
    this.intervalMs = this.minIntervalMs;
  }

  getProfile() {
    return this.get<{ emailAddress: string; historyId: string; messagesTotal: number }>("/profile");
  }

  listMessages(params: { q: string; pageToken?: string; maxResults?: number }) {
    return this.get<{ messages?: { id: string; threadId: string }[]; nextPageToken?: string; resultSizeEstimate?: number }>(
      "/messages",
      { q: params.q, maxResults: String(params.maxResults ?? 500), ...(params.pageToken ? { pageToken: params.pageToken } : {}) },
    );
  }

  /** All message ids matching `q`, newest first (Gmail's order). */
  async listAllMessageIds(q: string, limit = 10_000): Promise<string[]> {
    const ids: string[] = [];
    let pageToken: string | undefined;
    do {
      const page = await this.listMessages({ q, pageToken });
      for (const m of page.messages ?? []) ids.push(m.id);
      pageToken = page.nextPageToken;
    } while (pageToken && ids.length < limit);
    return ids.slice(0, limit);
  }

  getMessage(id: string) {
    return this.get<GmailMessage>(`/messages/${encodeURIComponent(id)}`, { format: "full" });
  }

  /** One page of mailbox changes since `startHistoryId`. A 404 means the id is too old. */
  listHistory(params: { startHistoryId: string; pageToken?: string }) {
    return this.get<GmailHistoryPage>("/history", {
      startHistoryId: params.startHistoryId,
      historyTypes: "messageAdded",
      maxResults: "500",
      ...(params.pageToken ? { pageToken: params.pageToken } : {}),
    });
  }

  /** Subscribe to change notifications on `topicName`. Expires after 7 days. */
  watch(params: { topicName: string; labelIds?: string[] }) {
    return this.request<{ historyId: string; expiration: string }>("POST", "/watch", undefined, {
      topicName: params.topicName,
      ...(params.labelIds ? { labelIds: params.labelIds, labelFilterBehavior: "INCLUDE" } : {}),
    });
  }

  /** Stop all change notifications for this mailbox. */
  async stop(): Promise<void> {
    await this.request<unknown>("POST", "/stop", undefined, undefined);
  }

  private get<T>(path: string, query?: Record<string, string>): Promise<T> {
    return this.request<T>("GET", path, query, undefined);
  }

  private async request<T>(method: "GET" | "POST", path: string, query: Record<string, string> | undefined, body: unknown): Promise<T> {
    const url = `${API}${path}${query ? `?${new URLSearchParams(query)}` : ""}`;
    let refreshed = false;

    for (let attempt = 0; ; attempt++) {
      const paused = this.pausedUntil - Date.now();
      if (paused > 0) await this.sleep(paused);
      if (this.intervalMs > 0) {
        const now = Date.now();
        const slot = Math.max(now, this.nextSlot);
        this.nextSlot = slot + this.intervalMs;
        if (slot > now) await this.sleep(slot - now);
      }
      const token = await this.opts.getAccessToken();
      const res = await this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
        },
        ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
        signal: AbortSignal.timeout(30_000),
      });

      if (res.ok) {
        // Additive speed-up: creep back toward the configured rate after throttling.
        if (this.intervalMs > this.minIntervalMs) this.intervalMs = Math.max(this.minIntervalMs, this.intervalMs - 2);
        const text = await res.text(); // users.stop answers 204 with no body
        return (text ? JSON.parse(text) : undefined) as T;
      }

      const reason = await readErrorReason(res);

      if (res.status === 401) {
        if (refreshed) throw new GmailAuthError();
        refreshed = true;
        await this.opts.getAccessToken({ forceRefresh: true });
        attempt--; // a token refresh is not a failed attempt
        continue;
      }

      if (res.status === 403 && reason && API_DISABLED_REASONS.has(reason)) throw new GmailApiDisabledError();

      const retryable = RETRYABLE_STATUS.has(res.status) || (res.status === 403 && reason && RATE_LIMIT_REASONS.has(reason));
      if (!retryable || attempt >= this.maxRetries) {
        throw new GmailApiError(res.status, reason, `Gmail ${method} ${path.split("/")[1]} failed with HTTP ${res.status}${reason ? ` (${reason})` : ""}`);
      }

      const delay = backoffMs(attempt, res.headers.get("retry-after"));
      if (res.status === 429 || res.status === 403) {
        this.pausedUntil = Math.max(this.pausedUntil, Date.now() + delay);
        // Multiplicative slow-down: Gmail's effective limit (rate and requests in flight)
        // is lower than the documented quota, so find it instead of assuming it.
        if (this.minIntervalMs > 0) this.intervalMs = Math.min(MAX_INTERVAL_MS, Math.max(this.intervalMs * 2, 50));
        log.info("gmail.rate_limited", { status: res.status, reason, attempt, delayMs: delay, intervalMs: this.intervalMs });
      }
      await this.sleep(delay);
    }
  }
}

export function backoffMs(attempt: number, retryAfter: string | null): number {
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  // "Equal jitter": at least half the exponential step, so retries really do slow down
  // (full jitter can retry almost immediately, which loses against a sustained rate limit).
  const cap = Math.min(32_000, 1000 * 2 ** attempt);
  return Math.floor(cap / 2 + Math.random() * (cap / 2));
}

/** Google's reasons for "this project hasn't enabled the API" (legacy and google.rpc forms). */
const API_DISABLED_REASONS = new Set(["accessNotConfigured", "SERVICE_DISABLED"]);

async function readErrorReason(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as {
      error?: { errors?: { reason?: string }[]; details?: { reason?: string }[]; status?: string };
    };
    return body.error?.errors?.[0]?.reason ?? body.error?.details?.find((d) => d.reason)?.reason ?? body.error?.status;
  } catch {
    return undefined;
  }
}
