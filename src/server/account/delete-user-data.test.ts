import { describe, expect, it, vi } from "vitest";

// delete-user-data imports the Prisma singleton; keep unit tests DB-free.
vi.mock("@/server/db", () => ({ prisma: {} }));
vi.mock("@/server/auth/tokens", () => ({ getDecryptedGoogleTokens: vi.fn() }));

const { revokeGoogleToken } = await import("./delete-user-data");

describe("revokeGoogleToken", () => {
  it("sends the token in a form body, never in the URL", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }));
    await expect(revokeGoogleToken("1//secret", fetchImpl)).resolves.toBe(true);

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://oauth2.googleapis.com/revoke");
    expect(url).not.toContain("secret");
    expect(init.method).toBe("POST");
    expect(String(init.body)).toBe("token=1%2F%2Fsecret");
  });

  it("reports failure without throwing so deletion still proceeds", async () => {
    const rejected = vi.fn(async () => new Response(null, { status: 400 }));
    await expect(revokeGoogleToken("t", rejected)).resolves.toBe(false);

    const offline = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(revokeGoogleToken("t", offline)).resolves.toBe(false);
  });
});
