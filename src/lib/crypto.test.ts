import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createTokenCipher, isEncrypted, TokenDecryptionError } from "./crypto";

const key = () => randomBytes(32).toString("base64");

describe("createTokenCipher", () => {
  it("round-trips plaintext", () => {
    const cipher = createTokenCipher(key());
    const secret = "1//0g-refresh-token-ünïcødé";
    expect(cipher.decrypt(cipher.encrypt(secret))).toBe(secret);
  });

  it("produces versioned, non-deterministic ciphertext", () => {
    const cipher = createTokenCipher(key());
    const a = cipher.encrypt("same");
    const b = cipher.encrypt("same");
    expect(a).not.toBe(b); // fresh IV every time
    expect(a.startsWith("v1.")).toBe(true);
    expect(isEncrypted(a)).toBe(true);
    expect(a).not.toContain("same");
  });

  it("rejects ciphertext that was tampered with", () => {
    const cipher = createTokenCipher(key());
    const [v, iv, tag, data] = cipher.encrypt("secret").split(".") as [string, string, string, string];
    const flipped = Buffer.from(data, "base64url");
    flipped[0] = (flipped[0] ?? 0) ^ 0xff;
    expect(() => cipher.decrypt([v, iv, tag, flipped.toString("base64url")].join("."))).toThrow(TokenDecryptionError);
  });

  it("rejects ciphertext encrypted under a different key", () => {
    const encrypted = createTokenCipher(key()).encrypt("secret");
    expect(() => createTokenCipher(key()).decrypt(encrypted)).toThrow(TokenDecryptionError);
  });

  it("rejects unknown formats instead of guessing", () => {
    const cipher = createTokenCipher(key());
    expect(() => cipher.decrypt("plaintext-token")).toThrow(TokenDecryptionError);
    expect(() => cipher.decrypt("v2.a.b.c")).toThrow(TokenDecryptionError);
    expect(isEncrypted("ya29.a0-plaintext")).toBe(false);
  });

  it("refuses keys that are not 32 bytes", () => {
    expect(() => createTokenCipher(randomBytes(16).toString("base64"))).toThrow(/32 bytes/);
    expect(() => createTokenCipher("")).toThrow(/32 bytes/);
  });
});
