import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Authenticated encryption for secrets at rest (OAuth refresh/access tokens).
 *
 * Format: `v1.<iv>.<authTag>.<ciphertext>` (each part base64url).
 *  - AES-256-GCM gives confidentiality *and* integrity: a tampered value fails to decrypt
 *    instead of silently producing garbage.
 *  - A fresh 96-bit IV per value (the GCM-recommended size); never reuse an IV with a key.
 *  - The version prefix leaves room for key rotation (`v2` with a new key) without a
 *    flag-day migration.
 */

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_BYTES = 32;

export interface TokenCipher {
  encrypt(plaintext: string): string;
  decrypt(payload: string): string;
}

export class TokenDecryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenDecryptionError";
  }
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(`${VERSION}.`) && value.split(".").length === 4;
}

export function createTokenCipher(base64Key: string): TokenCipher {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error(
      `TOKEN_ENCRYPTION_KEY must decode to ${KEY_BYTES} bytes (got ${key.length}). ` +
        "Generate one with: openssl rand -base64 32",
    );
  }

  return {
    encrypt(plaintext) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return [VERSION, iv, tag, ciphertext].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
    },

    decrypt(payload) {
      const parts = payload.split(".");
      if (parts.length !== 4 || parts[0] !== VERSION) {
        throw new TokenDecryptionError("Unrecognized ciphertext format");
      }
      const [, ivPart, tagPart, dataPart] = parts as [string, string, string, string];
      try {
        const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivPart, "base64url"));
        decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
        return Buffer.concat([decipher.update(Buffer.from(dataPart, "base64url")), decipher.final()]).toString("utf8");
      } catch {
        // Don't leak OpenSSL internals; the caller only needs to know it's unusable.
        throw new TokenDecryptionError("Ciphertext failed authentication (wrong key or tampered value)");
      }
    },
  };
}
