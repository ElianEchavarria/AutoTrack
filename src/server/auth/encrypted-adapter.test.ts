import { randomBytes } from "node:crypto";
import type { Adapter, AdapterAccount } from "next-auth/adapters";
import { describe, expect, it, vi } from "vitest";
import { createTokenCipher } from "@/lib/crypto";
import { decryptTokenFields, encryptTokenFields, withEncryptedTokens } from "./encrypted-adapter";

const cipher = createTokenCipher(randomBytes(32).toString("base64"));

const googleAccount: AdapterAccount = {
  userId: "user_1",
  type: "oidc",
  provider: "google",
  providerAccountId: "1234567890",
  access_token: "ya29.access",
  refresh_token: "1//refresh",
  id_token: "eyJhbGciOi.id.token",
  expires_at: 1_900_000_000,
  scope: "openid email https://www.googleapis.com/auth/gmail.readonly",
  token_type: "bearer",
};

describe("encryptTokenFields", () => {
  it("encrypts bearer tokens and drops the id token", () => {
    const stored = encryptTokenFields(googleAccount, cipher);
    expect(stored.access_token).not.toBe(googleAccount.access_token);
    expect(stored.refresh_token).not.toBe(googleAccount.refresh_token);
    expect(stored.id_token).toBeNull();
    // Non-secret fields pass through untouched.
    expect(stored.scope).toBe(googleAccount.scope);
    expect(stored.providerAccountId).toBe(googleAccount.providerAccountId);
  });

  it("leaves missing tokens missing (partial updates must not null out a stored refresh token)", () => {
    const stored = encryptTokenFields({ access_token: "a", refresh_token: undefined }, cipher);
    expect(stored.refresh_token).toBeUndefined();
  });

  it("round-trips through decryptTokenFields", () => {
    const restored = decryptTokenFields(encryptTokenFields(googleAccount, cipher), cipher);
    expect(restored.access_token).toBe("ya29.access");
    expect(restored.refresh_token).toBe("1//refresh");
  });
});

describe("withEncryptedTokens", () => {
  it("never passes plaintext tokens to the underlying adapter", async () => {
    const linkAccount = vi.fn(async (a: AdapterAccount) => a);
    const adapter = withEncryptedTokens({ linkAccount } as Adapter, cipher);

    await adapter.linkAccount!(googleAccount);

    const persisted = linkAccount.mock.calls[0]![0];
    const serialized = JSON.stringify(persisted);
    expect(serialized).not.toContain("ya29.access");
    expect(serialized).not.toContain("1//refresh");
    expect(serialized).not.toContain("eyJhbGciOi");
  });

  it("decrypts accounts read back through getAccount", async () => {
    const stored = encryptTokenFields(googleAccount, cipher);
    const adapter = withEncryptedTokens({ getAccount: vi.fn(async () => stored) } as Adapter, cipher);

    const account = await adapter.getAccount!("1234567890", "google");
    expect(account?.refresh_token).toBe("1//refresh");
  });

  it("keeps every other adapter method intact", () => {
    const getUser = vi.fn();
    const adapter = withEncryptedTokens({ getUser } as unknown as Adapter, cipher);
    expect(adapter.getUser).toBe(getUser);
  });
});
