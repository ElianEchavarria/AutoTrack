import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";
import { log } from "@/server/logger";

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * Same key, same email: Resend drops a repeat within 24h. Reminder and digest jobs pass
   * a key derived from what they send, so a job retried after a timeout can't double-send.
   */
  idempotencyKey: string;
  /** For logs only (never the address or subject). */
  tag: "reminder" | "digest" | "test";
}

export class MailerError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "MailerError";
  }

  /** 4xx other than rate limiting won't succeed on retry (bad sender, invalid address...). */
  get retryable(): boolean {
    return this.status === 429 || this.status >= 500;
  }
}

const RESEND_URL = "https://api.resend.com/emails";
const OUTBOX_DIR = path.join(process.cwd(), ".outbox");

/**
 * Sends AutoTrack's own notifications (reminders, digests) from AutoTrack's address via
 * Resend. This never touches the user's Gmail: the OAuth scope is read-only.
 *
 * Without RESEND_API_KEY (local development) the email is written to .outbox/ instead,
 * so reminders and digests can be checked without an email account.
 */
export async function sendEmail(email: OutgoingEmail, fetchImpl: typeof fetch = fetch): Promise<{ id: string }> {
  const apiKey = env.RESEND_API_KEY;
  if (!apiKey) {
    if (env.isProduction) throw new MailerError(0, "RESEND_API_KEY is not set");
    return writeToOutbox(email);
  }

  const res = await fetchImpl(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": email.idempotencyKey,
    },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [email.to], subject: email.subject, html: email.html, text: email.text }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string; name?: string } | null;
    throw new MailerError(res.status, `Resend responded ${res.status}${body?.message ? `: ${body.message}` : ""}`);
  }
  const { id } = (await res.json()) as { id: string };
  log.info("mail.sent", { tag: email.tag, id });
  return { id };
}

async function writeToOutbox(email: OutgoingEmail): Promise<{ id: string }> {
  await mkdir(OUTBOX_DIR, { recursive: true });
  const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${email.idempotencyKey.replace(/[^\w-]/g, "_")}`;
  const file = path.join(OUTBOX_DIR, `${name}.html`);
  const header = `<!-- To: ${escapeComment(email.to)}\n     Subject: ${escapeComment(email.subject)} -->\n`;
  await writeFile(file, header + email.html, "utf8");
  await writeFile(path.join(OUTBOX_DIR, `${name}.txt`), `To: ${email.to}\nSubject: ${email.subject}\n\n${email.text}`, "utf8");
  log.info("mail.outbox", { tag: email.tag, file: path.relative(process.cwd(), file) });
  return { id: `outbox:${name}` };
}

function escapeComment(s: string): string {
  return s.replace(/--/g, "- -");
}
