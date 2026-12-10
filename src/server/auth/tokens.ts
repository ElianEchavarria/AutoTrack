import type { Account as AuthAccount } from "next-auth";
import { createTokenCipher, type TokenCipher } from "@/lib/crypto";
import { env } from "@/lib/env";
import { prisma } from "@/server/db";
import { decryptTokenFields, encryptTokenFields } from "./encrypted-adapter";

let cipher: TokenCipher | undefined;

export function getTokenCipher(): TokenCipher {
  cipher ??= createTokenCipher(env.TOKEN_ENCRYPTION_KEY);
  return cipher;
}

/** The user's Google account row with tokens still encrypted (safe for status checks). */
export function getGoogleAccount(userId: string) {
  return prisma.account.findFirst({
    where: { userId, provider: "google" },
    select: { providerAccountId: true, scope: true, refresh_token: true, access_token: true, expires_at: true },
  });
}

/** Plaintext tokens for server-side Gmail calls. Never pass the result to a client component. */
export async function getDecryptedGoogleTokens(userId: string) {
  const account = await getGoogleAccount(userId);
  return account ? decryptTokenFields(account, getTokenCipher()) : null;
}

/**
 * Auth.js only calls `linkAccount` the *first* time a provider is linked. On later
 * sign-ins Google hands us fresh tokens (and possibly different scopes), which Auth.js
 * would otherwise discard. We persist them here so a user who re-consents after
 * unticking Gmail is immediately reconnected.
 */
export async function persistGoogleTokensOnSignIn(account: AuthAccount): Promise<void> {
  if (account.provider !== "google") return;

  const encrypted = encryptTokenFields(
    { access_token: account.access_token, refresh_token: account.refresh_token },
    getTokenCipher(),
  );

  await prisma.account.updateMany({
    where: { provider: "google", providerAccountId: account.providerAccountId },
    data: {
      access_token: encrypted.access_token ?? null,
      // Google omits the refresh token on some re-consents; keep the stored one then.
      ...(encrypted.refresh_token ? { refresh_token: encrypted.refresh_token } : {}),
      expires_at: account.expires_at ?? null,
      scope: account.scope ?? null,
      id_token: null,
    },
  });
}
