import { describe, expect, it } from "vitest";
import {
  GMAIL_READONLY_SCOPE,
  GOOGLE_AUTHORIZATION_PARAMS,
  GOOGLE_OAUTH_SCOPES,
  gmailConnectionState,
  hasGmailReadonlyScope,
} from "./google";

describe("scope policy", () => {
  it("requests gmail.readonly and no other Gmail scope", () => {
    const requested: readonly string[] = GOOGLE_OAUTH_SCOPES;
    const gmailScopes = requested.filter(
      (s) => s.startsWith("https://www.googleapis.com/auth/gmail") || s === "https://mail.google.com/",
    );
    expect(gmailScopes).toEqual([GMAIL_READONLY_SCOPE]);
    expect(GOOGLE_AUTHORIZATION_PARAMS.scope.split(" ")).toEqual([...GOOGLE_OAUTH_SCOPES]);
  });

  it("asks for offline access so the worker can sync while the user is away", () => {
    expect(GOOGLE_AUTHORIZATION_PARAMS.access_type).toBe("offline");
  });
});

describe("hasGmailReadonlyScope", () => {
  it("matches the exact scope, not a prefix or substring", () => {
    expect(hasGmailReadonlyScope(`openid ${GMAIL_READONLY_SCOPE}`)).toBe(true);
    expect(hasGmailReadonlyScope("openid email profile")).toBe(false);
    expect(hasGmailReadonlyScope(`${GMAIL_READONLY_SCOPE}.extra`)).toBe(false);
    expect(hasGmailReadonlyScope(null)).toBe(false);
  });
});

describe("gmailConnectionState", () => {
  const scope = `openid email ${GMAIL_READONLY_SCOPE}`;

  it("is connected with the scope and a refresh token", () => {
    expect(gmailConnectionState({ scope, refresh_token: "v1.x.y.z" })).toEqual({ connected: true });
  });

  it("explains why it is not connected", () => {
    expect(gmailConnectionState(null)).toEqual({ connected: false, reason: "NO_GOOGLE_ACCOUNT" });
    expect(gmailConnectionState({ scope: "openid email", refresh_token: "v1.x.y.z" })).toEqual({
      connected: false,
      reason: "SCOPE_NOT_GRANTED",
    });
    expect(gmailConnectionState({ scope, refresh_token: null })).toEqual({
      connected: false,
      reason: "NO_REFRESH_TOKEN",
    });
  });
});
