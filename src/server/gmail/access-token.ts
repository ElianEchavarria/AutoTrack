import { GmailAuthError } from "./errors";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
/** Refresh a minute early so a token never expires mid-request. */
const EXPIRY_SKEW_MS = 60_000;

export interface StoredTokens {
  access_token: string | null;
  refresh_token: string | null;
  /** seconds since epoch, as Auth.js stores it */
  expires_at: number | null;
}

export interface RefreshedTokens {
  access_token: string;
  expires_at: number;
  /** Google may rotate the refresh token; persist it if present. */
  refresh_token?: string;
  scope?: string;
}

export interface AccessTokenDeps {
  loadTokens(userId: string): Promise<StoredTokens | null>;
  saveTokens(userId: string, tokens: RefreshedTokens): Promise<void>;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export type AccessTokenProvider = (userId: string, opts?: { forceRefresh?: boolean }) => Promise<string>;

/**
 * Returns a cached access token, refreshing it with the stored refresh token when needed.
 * Dependencies are injected so the refresh logic is unit-testable without a DB or network.
 */
export function createAccessTokenProvider(deps: AccessTokenDeps): AccessTokenProvider {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  // Parallel Gmail calls for one user share a single in-flight refresh.
  const inflight = new Map<string, Promise<string>>();

  async function refresh(userId: string, refreshToken: string): Promise<string> {
    const res = await fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: deps.clientId,
        client_secret: deps.clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
      scope?: string;
      error?: string;
    };

    if (!res.ok || !body.access_token) {
      // invalid_grant = user revoked access, or a Testing-mode token hit its 7-day expiry.
      if (body.error === "invalid_grant") throw new GmailAuthError();
      // e.g. invalid_client = our own misconfiguration: retryable once fixed, not the user's fault.
      throw new Error(`Google token refresh failed with HTTP ${res.status} (${body.error ?? "unknown"})`);
    }

    const tokens: RefreshedTokens = {
      access_token: body.access_token,
      expires_at: Math.floor(now() / 1000) + (body.expires_in ?? 3600),
      ...(body.refresh_token ? { refresh_token: body.refresh_token } : {}),
      ...(body.scope ? { scope: body.scope } : {}),
    };
    await deps.saveTokens(userId, tokens);
    return tokens.access_token;
  }

  return async (userId, { forceRefresh = false } = {}) => {
    const stored = await deps.loadTokens(userId);
    if (!stored?.refresh_token) throw new GmailAuthError("No Google refresh token on file. Sign in again.");

    const fresh = stored.access_token && stored.expires_at && stored.expires_at * 1000 - EXPIRY_SKEW_MS > now();
    if (fresh && !forceRefresh) return stored.access_token as string;

    const pending = inflight.get(userId);
    if (pending) return pending;
    const promise = refresh(userId, stored.refresh_token).finally(() => inflight.delete(userId));
    inflight.set(userId, promise);
    return promise;
  };
}
