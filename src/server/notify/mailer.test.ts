import { afterEach, describe, expect, it, vi } from "vitest";
import { MailerError, sendEmail } from "./mailer";

const email = { to: "me@example.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi", idempotencyKey: "reminder-r1", tag: "reminder" as const };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("sendEmail (Resend)", () => {
  it("posts to Resend with the idempotency key and configured sender", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "AutoTrack <alerts@autotrack.test>");
    const fetchImpl = vi.fn(async () => Response.json({ id: "abc" }));

    await expect(sendEmail(email, fetchImpl)).resolves.toEqual({ id: "abc" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    const headers = init.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("reminder-r1");
    expect(headers.Authorization).toBe("Bearer re_test");
    expect(JSON.parse(String(init.body))).toMatchObject({ from: "AutoTrack <alerts@autotrack.test>", to: ["me@example.com"], subject: "Hi" });
  });

  it("marks validation errors as permanent and rate limits / outages as retryable", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    const fail = (status: number) => vi.fn(async () => Response.json({ message: "nope" }, { status }));

    const invalid = await sendEmail(email, fail(422)).catch((e: MailerError) => e);
    expect(invalid).toBeInstanceOf(MailerError);
    expect((invalid as MailerError).retryable).toBe(false);
    expect(((await sendEmail(email, fail(429)).catch((e) => e)) as MailerError).retryable).toBe(true);
    expect(((await sendEmail(email, fail(503)).catch((e) => e)) as MailerError).retryable).toBe(true);
  });

  it("refuses to silently drop email in production without an API key", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("NODE_ENV", "production");
    await expect(sendEmail(email, vi.fn())).rejects.toThrow("RESEND_API_KEY is not set");
  });
});
