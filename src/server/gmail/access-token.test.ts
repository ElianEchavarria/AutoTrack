import { describe, expect, it, vi } from "vitest";
import { createAccessTokenProvider, type StoredTokens } from "./access-token";
import { GmailAuthError } from "./errors";

const NOW = 1_800_000_000_000;

function setup(stored: StoredTokens | null, response: Response) {
  const saveTokens = vi.fn(async () => {});
  const fetchImpl = vi.fn(async () => response.clone());
  const provider = createAccessTokenProvider({
    clientId: "cid",
    clientSecret: "secret",
    loadTokens: async () => stored,
    saveTokens,
    fetchImpl,
    now: () => NOW,
  });
  return { provider, saveTokens, fetchImpl };
}

const ok = new Response(JSON.stringify({ access_token: "new", expires_in: 3599 }), { status: 200 });

describe("createAccessTokenProvider", () => {
  it("returns the cached token while it is fresh", async () => {
    const { provider, fetchImpl } = setup({ access_token: "cached", refresh_token: "r", expires_at: NOW / 1000 + 600 }, ok);
    await expect(provider("u")).resolves.toBe("cached");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refreshes when expiring within a minute and persists the result", async () => {
    const { provider, saveTokens } = setup({ access_token: "old", refresh_token: "r", expires_at: NOW / 1000 + 30 }, ok);
    await expect(provider("u")).resolves.toBe("new");
    expect(saveTokens).toHaveBeenCalledWith("u", { access_token: "new", expires_at: NOW / 1000 + 3599 });
  });

  it("deduplicates concurrent refreshes", async () => {
    const { provider, fetchImpl } = setup({ access_token: null, refresh_token: "r", expires_at: null }, ok);
    await Promise.all([provider("u"), provider("u"), provider("u")]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("maps invalid_grant to GmailAuthError", async () => {
    const revoked = new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
    const { provider } = setup({ access_token: null, refresh_token: "r", expires_at: null }, revoked);
    await expect(provider("u")).rejects.toBeInstanceOf(GmailAuthError);
  });

  it("requires a refresh token", async () => {
    const { provider } = setup({ access_token: "a", refresh_token: null, expires_at: null }, ok);
    await expect(provider("u")).rejects.toBeInstanceOf(GmailAuthError);
  });
});
