/**
 * Google OAuth scope policy. This file is the single source of truth for what we
 * ask Google for; a unit test asserts we never request more than read-only Gmail.
 */

export const GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

export const GOOGLE_OAUTH_SCOPES = ["openid", "email", "profile", GMAIL_READONLY_SCOPE] as const;

export const GOOGLE_AUTHORIZATION_PARAMS = {
  scope: GOOGLE_OAUTH_SCOPES.join(" "),
  // offline + consent => Google issues a refresh token on every sign-in, which the
  // background worker needs to read mail while the user is away.
  access_type: "offline",
  prompt: "consent",
  include_granted_scopes: "true",
} as const;

export function parseScopes(scope: string | null | undefined): string[] {
  return scope ? scope.split(/\s+/).filter(Boolean) : [];
}

/**
 * Google's consent screen lets users untick individual scopes, so "signed in"
 * does not imply "Gmail connected". Always check what was actually granted.
 */
export function hasGmailReadonlyScope(scope: string | null | undefined): boolean {
  return parseScopes(scope).includes(GMAIL_READONLY_SCOPE);
}

export type GmailConnectionState =
  | { connected: true }
  | { connected: false; reason: "NO_GOOGLE_ACCOUNT" | "SCOPE_NOT_GRANTED" | "NO_REFRESH_TOKEN" };

export function gmailConnectionState(
  account: { scope: string | null; refresh_token: string | null } | null,
): GmailConnectionState {
  if (!account) return { connected: false, reason: "NO_GOOGLE_ACCOUNT" };
  if (!hasGmailReadonlyScope(account.scope)) return { connected: false, reason: "SCOPE_NOT_GRANTED" };
  if (!account.refresh_token) return { connected: false, reason: "NO_REFRESH_TOKEN" };
  return { connected: true };
}
