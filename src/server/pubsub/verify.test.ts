import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createPushVerifier, PushAuthError, type Jwks } from "./verify";

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const AUDIENCE = "https://autotrack.example/api/gmail/push";
const SA = "push-auth@autotrack-123.iam.gserviceaccount.com";

const google = generateKeyPairSync("rsa", { modulusLength: 2048 });
const attacker = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwks: Jwks = { keys: [{ ...google.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] };

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

function token(claims: Record<string, unknown> = {}, opts: { kid?: string; key?: typeof google.privateKey; alg?: string } = {}) {
  const header = b64({ alg: opts.alg ?? "RS256", kid: opts.kid ?? "k1", typ: "JWT" });
  const payload = b64({
    iss: "https://accounts.google.com",
    aud: AUDIENCE,
    email: SA,
    email_verified: true,
    sub: "1234",
    iat: NOW / 1000 - 10,
    exp: NOW / 1000 + 3600,
    ...claims,
  });
  const sig = sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), opts.key ?? google.privateKey).toString("base64url");
  return `Bearer ${header}.${payload}.${sig}`;
}

function verifier(getJwks: (opts: { refresh: boolean }) => Promise<Jwks> = vi.fn(async () => jwks)) {
  return { verify: createPushVerifier({ audience: AUDIENCE, serviceAccount: SA, getJwks, now: () => NOW }), getJwks };
}

const rejects = async (p: Promise<unknown>, reason: string) => {
  await expect(p).rejects.toThrow(PushAuthError);
  await expect(p).rejects.toThrow(reason);
};

describe("Pub/Sub push token verification", () => {
  it("accepts a Google-signed token for our audience and service account", async () => {
    const claims = await verifier().verify(token());
    expect(claims.email).toBe(SA);
  });

  it("rejects a missing or malformed Authorization header", async () => {
    const { verify } = verifier();
    await rejects(verify(null), "missing bearer token");
    await rejects(verify("Basic abc"), "missing bearer token");
    await rejects(verify("Bearer not-a-jwt"), "malformed token");
  });

  it("rejects a token signed by anyone but Google", async () => {
    await rejects(verifier().verify(token({}, { key: attacker.privateKey })), "bad signature");
  });

  it("rejects tampered claims", async () => {
    const [h, , s] = token().slice(7).split(".");
    const forged = b64({ iss: "https://accounts.google.com", aud: AUDIENCE, email: SA, email_verified: true, exp: NOW / 1000 + 99999 });
    await rejects(verifier().verify(`Bearer ${h}.${forged}.${s}`), "bad signature");
  });

  it("rejects tokens minted for another audience, issuer or service account", async () => {
    const { verify } = verifier();
    await rejects(verify(token({ aud: "https://other.example/hook" })), "wrong audience");
    await rejects(verify(token({ iss: "https://evil.example" })), "wrong issuer");
    await rejects(verify(token({ email: "someone@gmail.com" })), "wrong service account");
    await rejects(verify(token({ email_verified: false })), "wrong service account");
  });

  it("rejects expired tokens, allowing a minute of clock skew", async () => {
    const { verify } = verifier();
    await rejects(verify(token({ exp: NOW / 1000 - 120 })), "expired");
    await expect(verify(token({ exp: NOW / 1000 - 30 }))).resolves.toBeTruthy();
  });

  it("rejects the 'none' algorithm and HMAC tokens", async () => {
    await rejects(verifier().verify(token({}, { alg: "none" })), "unsupported algorithm");
    await rejects(verifier().verify(token({}, { alg: "HS256" })), "unsupported algorithm");
  });

  it("refetches keys once when it sees an unknown key id (Google rotated)", async () => {
    const rotated = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const getJwks = vi.fn(async ({ refresh }: { refresh: boolean }) =>
      refresh ? { keys: [{ ...rotated.publicKey.export({ format: "jwk" }), kid: "k2" }] } : jwks,
    );
    const { verify } = verifier(getJwks);
    await expect(verify(token({}, { kid: "k2", key: rotated.privateKey }))).resolves.toBeTruthy();
    expect(getJwks).toHaveBeenCalledTimes(2);

    await rejects(verify(token({}, { kid: "k9" })), "unknown signing key");
  });
});
