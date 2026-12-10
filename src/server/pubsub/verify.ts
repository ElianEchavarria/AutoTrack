import { createPublicKey, verify as verifySignature, type JsonWebKey, type KeyObject } from "node:crypto";

/**
 * Verifies the OIDC token Pub/Sub attaches to authenticated push requests.
 *
 * The push subscription is configured to sign a Google ID token as a service account we
 * choose, with an audience we choose. Anyone can POST to the webhook URL, so a request
 * counts only if all of these hold:
 *  - the JWT is RS256-signed by one of Google's current keys,
 *  - it was issued by accounts.google.com and hasn't expired,
 *  - its audience is ours (a token minted for another service can't be replayed here),
 *  - it was issued for our push service account, with a verified email.
 *
 * Implemented with node:crypto against Google's published JWKS rather than adding
 * google-auth-library for one check.
 */

const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
const CLOCK_SKEW_S = 60;

export class PushAuthError extends Error {
  constructor(reason: string) {
    super(`Push request rejected: ${reason}`);
    this.name = "PushAuthError";
  }
}

interface Jwk extends JsonWebKey {
  kid?: string;
}

export interface Jwks {
  keys: Jwk[];
}

export interface PushVerifierOptions {
  audience: string;
  serviceAccount: string;
  /** Returns Google's signing keys. Defaults to fetching and caching GOOGLE_JWKS_URL. */
  getJwks?: (opts: { refresh: boolean }) => Promise<Jwks>;
  now?: () => number;
}

export interface PushClaims {
  iss: string;
  aud: string;
  email: string;
  email_verified: boolean;
  exp: number;
  iat: number;
  sub: string;
}

export function createPushVerifier(opts: PushVerifierOptions) {
  const getJwks = opts.getJwks ?? cachedGoogleJwks();
  const now = opts.now ?? (() => Date.now());
  const serviceAccount = opts.serviceAccount.toLowerCase();

  return async function verifyPushToken(authorization: string | null): Promise<PushClaims> {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? "")?.[1];
    if (!token) throw new PushAuthError("missing bearer token");

    const parts = token.split(".");
    if (parts.length !== 3) throw new PushAuthError("malformed token");
    const [headerB64, payloadB64, signatureB64] = parts as [string, string, string];

    const header = decodeJson<{ alg?: string; kid?: string }>(headerB64);
    if (header.alg !== "RS256" || !header.kid) throw new PushAuthError("unsupported algorithm");

    // Google rotates keys; an unknown kid means our cache is stale, so refetch once.
    let key = findKey(await getJwks({ refresh: false }), header.kid);
    key ??= findKey(await getJwks({ refresh: true }), header.kid);
    if (!key) throw new PushAuthError("unknown signing key");

    const signed = Buffer.from(`${headerB64}.${payloadB64}`);
    if (!verifySignature("RSA-SHA256", signed, key, Buffer.from(signatureB64, "base64url"))) {
      throw new PushAuthError("bad signature");
    }

    const claims = decodeJson<Partial<PushClaims>>(payloadB64);
    const nowS = Math.floor(now() / 1000);
    if (!claims.iss || !ISSUERS.has(claims.iss)) throw new PushAuthError("wrong issuer");
    if (claims.aud !== opts.audience) throw new PushAuthError("wrong audience");
    if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_S < nowS) throw new PushAuthError("expired");
    if (typeof claims.iat === "number" && claims.iat - CLOCK_SKEW_S > nowS) throw new PushAuthError("issued in the future");
    if (claims.email?.toLowerCase() !== serviceAccount || claims.email_verified !== true) {
      throw new PushAuthError("wrong service account");
    }
    return claims as PushClaims;
  };
}

function decodeJson<T>(segment: string): T {
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as T;
  } catch {
    throw new PushAuthError("malformed token");
  }
}

function findKey(jwks: Jwks, kid: string): KeyObject | null {
  const jwk = jwks.keys.find((k) => k.kid === kid && (k.kty === "RSA" || k.kty === undefined));
  if (!jwk) return null;
  try {
    return createPublicKey({ key: jwk, format: "jwk" });
  } catch {
    return null;
  }
}

/** Fetch Google's JWKS, cached for as long as its Cache-Control allows (keys rotate ~daily). */
function cachedGoogleJwks(fetchImpl: typeof fetch = fetch) {
  let cache: { jwks: Jwks; expiresAt: number } | null = null;
  return async ({ refresh }: { refresh: boolean }): Promise<Jwks> => {
    if (cache && !refresh && cache.expiresAt > Date.now()) return cache.jwks;
    const res = await fetchImpl(GOOGLE_JWKS_URL, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new Error(`Fetching Google signing keys failed with HTTP ${res.status}`);
    const jwks = (await res.json()) as Jwks;
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 3600);
    cache = { jwks, expiresAt: Date.now() + Math.min(maxAge, 24 * 3600) * 1000 };
    return jwks;
  };
}
