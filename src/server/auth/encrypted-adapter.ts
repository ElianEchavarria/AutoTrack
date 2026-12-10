import type { Adapter, AdapterAccount } from "next-auth/adapters";
import type { TokenCipher } from "@/lib/crypto";

/** Fields of an OAuth account that are bearer credentials and must never hit disk in clear. */
const SECRET_FIELDS = ["access_token", "refresh_token"] as const;

type TokenFields = Partial<Record<(typeof SECRET_FIELDS)[number] | "id_token", string | null | undefined>>;

/**
 * Returns a copy with secrets encrypted and the ID token dropped (data minimization:
 * we never need it after sign-in). `undefined` stays `undefined` so partial updates
 * don't overwrite a stored refresh token with null.
 */
export function encryptTokenFields<T extends TokenFields>(account: T, cipher: TokenCipher): T {
  const out: T = { ...account };
  for (const field of SECRET_FIELDS) {
    const value = account[field];
    if (typeof value === "string" && value.length > 0) {
      (out as TokenFields)[field] = cipher.encrypt(value);
    }
  }
  if ("id_token" in out) (out as TokenFields).id_token = null;
  return out;
}

export function decryptTokenFields<T extends TokenFields>(account: T, cipher: TokenCipher): T {
  const out: T = { ...account };
  for (const field of SECRET_FIELDS) {
    const value = account[field];
    if (typeof value === "string" && value.length > 0) {
      (out as TokenFields)[field] = cipher.decrypt(value);
    }
  }
  return out;
}

/**
 * Wraps any Auth.js adapter so OAuth tokens are encrypted before they reach the
 * database. Implemented as a decorator rather than a fork of the Prisma adapter so
 * we keep upstream fixes for free and the encryption is testable in isolation.
 */
export function withEncryptedTokens(base: Adapter, cipher: TokenCipher): Adapter {
  const adapter: Adapter = { ...base };

  if (base.linkAccount) {
    const linkAccount = base.linkAccount.bind(base);
    adapter.linkAccount = (account: AdapterAccount) => linkAccount(encryptTokenFields(account, cipher));
  }

  if (base.getAccount) {
    const getAccount = base.getAccount.bind(base);
    adapter.getAccount = async (providerAccountId, provider) => {
      const account = await getAccount(providerAccountId, provider);
      return account ? decryptTokenFields(account, cipher) : null;
    };
  }

  return adapter;
}
