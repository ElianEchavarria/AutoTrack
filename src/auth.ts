import { PrismaAdapter } from "@auth/prisma-adapter";
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import type { TokenCipher } from "@/lib/crypto";
import { withEncryptedTokens } from "@/server/auth/encrypted-adapter";
import { GOOGLE_AUTHORIZATION_PARAMS } from "@/server/auth/google";
import { getTokenCipher, persistGoogleTokensOnSignIn } from "@/server/auth/tokens";
import { prisma } from "@/server/db";
import { startBackfillIfNeeded } from "@/server/pipeline/triggers";

// @auth/prisma-adapter is typed against `@prisma/client`; Prisma 7 generates the client
// into src/generated. Same runtime shape, different nominal type.
const baseAdapter = PrismaAdapter(prisma as unknown as Parameters<typeof PrismaAdapter>[0]);

// Resolve the key on first use, not at import, so builds and tooling don't need it.
const lazyCipher: TokenCipher = {
  encrypt: (plaintext) => getTokenCipher().encrypt(plaintext),
  decrypt: (payload) => getTokenCipher().decrypt(payload),
};

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: {
    ...withEncryptedTokens(baseAdapter, lazyCipher),
    // Idempotent: signing out after "delete my data" must not throw because the
    // session row was already removed by the cascade.
    async deleteSession(sessionToken) {
      await prisma.session.deleteMany({ where: { sessionToken } });
    },
  },
  // Database sessions (not JWT) so deleting a user or revoking access ends their
  // sessions immediately, and nothing sensitive lives in a cookie.
  session: { strategy: "database", maxAge: 30 * 24 * 60 * 60 },
  providers: [Google({ authorization: { params: GOOGLE_AUTHORIZATION_PARAMS } })],
  pages: { signIn: "/", error: "/" },
  callbacks: {
    session({ session, user }) {
      session.user.id = user.id;
      return session;
    },
  },
  events: {
    async signIn({ user, account }) {
      if (!account) return;
      await persistGoogleTokensOnSignIn(account);
      if (user.id) await startBackfillIfNeeded(user.id, account.scope);
    },
  },
});
