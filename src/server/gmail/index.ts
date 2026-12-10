import { env } from "@/lib/env";
import { getDecryptedGoogleTokens, getTokenCipher } from "@/server/auth/tokens";
import { prisma } from "@/server/db";
import { createAccessTokenProvider, type AccessTokenProvider } from "./access-token";
import { GmailClient } from "./client";

let provider: AccessTokenProvider | undefined;

function accessTokenProvider(): AccessTokenProvider {
  provider ??= createAccessTokenProvider({
    clientId: env.AUTH_GOOGLE_ID,
    clientSecret: env.AUTH_GOOGLE_SECRET,
    loadTokens: getDecryptedGoogleTokens,
    async saveTokens(userId, tokens) {
      const cipher = getTokenCipher();
      await prisma.account.updateMany({
        where: { userId, provider: "google" },
        data: {
          access_token: cipher.encrypt(tokens.access_token),
          expires_at: tokens.expires_at,
          ...(tokens.refresh_token ? { refresh_token: cipher.encrypt(tokens.refresh_token) } : {}),
          ...(tokens.scope ? { scope: tokens.scope } : {}),
        },
      });
    },
  });
  return provider;
}

export function gmailClientForUser(userId: string): GmailClient {
  const getToken = accessTokenProvider();
  return new GmailClient({ getAccessToken: (opts) => getToken(userId, opts) });
}

export { GmailApiDisabledError, GmailApiError, GmailAuthError } from "./errors";
export { parseGmailMessage } from "./mime";
export type { ParsedEmail } from "./types";
